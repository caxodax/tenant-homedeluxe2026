import { ALL_TENANT_PERMISSIONS, hasPermission } from '@/lib/auth/rbac';
import { TenantAuthError, type AccessibleStoreScope } from '@/lib/auth/tenant-guard';
import { convertCurrencyAmount } from '@/lib/currency';

export interface PolicyActor {
  role: string;
  customPermissions?: string[] | null;
  isSuperAdmin?: boolean;
}

export function isFinanceOrAdmin(actor: PolicyActor): boolean {
  return (
    Boolean(actor.isSuperAdmin) ||
    actor.role === 'OWNER' ||
    hasPermission(actor.role, 'finance', actor.customPermissions)
  );
}

/**
 * Exige que el `targetStoreId` pertenezca al ámbito de sucursales del actor.
 */
export function assertStoreInScope(
  scope: AccessibleStoreScope,
  targetStoreId: string | null | undefined,
  label = 'registro',
  options?: { allowNullForGlobalOnly?: boolean }
): void {
  if (!targetStoreId) {
    if (options?.allowNullForGlobalOnly && scope.storeIds !== null) {
      throw new TenantAuthError(
        `Tu acceso por sucursal no permite operar sobre ${label} globales.`,
        403
      );
    }
    return;
  }

  if (scope.storeIds !== null && !scope.storeIds.includes(targetStoreId)) {
    throw new TenantAuthError(`No tienes acceso a la sucursal del ${label} solicitado.`, 403);
  }
}

/**
 * Reglas de autorización por rol y máquina de estados para `orders.status`.
 */
export function canTransitionOrderStatus(
  actor: PolicyActor,
  fromStatus: string,
  toStatus: string
): { allowed: true } | { allowed: false; statusCode: 400 | 403; reason: string } {
  const from = fromStatus.trim().toUpperCase();
  const to = toStatus.trim().toUpperCase();
  if (from === to) return { allowed: true };

  if (from === 'CANCELLED') {
    return { allowed: false, statusCode: 400, reason: 'Un pedido anulado no puede reactivarse.' };
  }
  if (from === 'DELIVERED' && to !== 'CANCELLED') {
    return { allowed: false, statusCode: 400, reason: 'Un pedido entregado no puede retroceder de estado.' };
  }
  if (
    ['CREATED', 'PENDING_PAYMENT_VERIFICATION', 'PREORDER_PENDING_REVIEW'].includes(from) &&
    ['EN_ROUTE', 'DELIVERED'].includes(to)
  ) {
    return {
      allowed: false,
      statusCode: 400,
      reason: 'El pedido debe confirmarse y prepararse antes de pasar a despacho o entrega.',
    };
  }

  const privileged = isFinanceOrAdmin(actor);
  if (to === 'CANCELLED' && !privileged) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Solo Gerencia, Propietario o Finanzas puede cancelar pedidos.',
    };
  }
  const canCashierConfirm =
    actor.role === 'CASHIER' && hasPermission(actor.role, 'pos', actor.customPermissions);
  if (to === 'CONFIRMED' && !privileged && !canCashierConfirm) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Tu rol no está autorizado para confirmar pedidos manualmente.',
    };
  }

  if (!privileged) {
    if (actor.role === 'KITCHEN') {
      const kitchenAllowed =
        (from === 'CONFIRMED' && (to === 'PREPARING' || to === 'READY_FOR_PICKUP')) ||
        (from === 'PREPARING' && to === 'READY_FOR_PICKUP');
      if (!kitchenAllowed) {
        return {
          allowed: false,
          statusCode: 403,
          reason: 'Cocina solo puede avanzar pedidos confirmados hacia Preparando o Listo.',
        };
      }
    } else if (actor.role === 'DELIVERY') {
      const deliveryAllowed =
        (from === 'READY_FOR_PICKUP' && (to === 'EN_ROUTE' || to === 'DELIVERED')) ||
        (from === 'EN_ROUTE' && to === 'DELIVERED');
      if (!deliveryAllowed) {
        return {
          allowed: false,
          statusCode: 403,
          reason: 'Despacho solo puede mover pedidos listos a En Camino o Entregado.',
        };
      }
    } else if (
      actor.role === 'WAITER' ||
      actor.role === 'INVENTORY' ||
      actor.role === 'SALES_REP' ||
      actor.role === 'SPECIALIST'
    ) {
      if (['CONFIRMED', 'CANCELLED', 'EN_ROUTE', 'DELIVERED'].includes(to)) {
        return {
          allowed: false,
          statusCode: 403,
          reason: 'Tu rol no está autorizado para ejecutar esa transición de estado.',
        };
      }
    }
  }

  return { allowed: true };
}

export function canAttachPaymentProof(actor: PolicyActor): boolean {
  return (
    isFinanceOrAdmin(actor) ||
    (actor.role === 'CASHIER' && hasPermission(actor.role, 'pos', actor.customPermissions)) ||
    (actor.role === 'SALES_REP' && hasPermission(actor.role, 'quotes', actor.customPermissions)) ||
    hasPermission(actor.role, 'cxc', actor.customPermissions)
  );
}

export function canAssignDriver(actor: PolicyActor): boolean {
  if (isFinanceOrAdmin(actor)) return true;
  return (
    ['MANAGER', 'DELIVERY', 'CASHIER'].includes(actor.role) &&
    hasPermission(actor.role, 'orders', actor.customPermissions)
  );
}

export interface StaffMutationGuardDetails {
  isSelf?: boolean;
  hasRoleChange?: boolean;
  hasCustomPermissionsUpdate?: boolean;
  hasAssignedStoreUpdate?: boolean;
  hasAccessibleStoresUpdate?: boolean;
  actorCustomPermissions?: string[] | null;
  actorIsGlobalStore?: boolean;
  actorAllowedStoreIds?: string[];
  targetPrevAssignedStoreId?: string | null;
  targetPrevAccessibleStoreIds?: string[] | null;
  nextCustomPermissions?: string[] | null;
  nextAssignedStoreId?: string | null;
  nextAccessibleStoreIds?: string[] | null;
}

/**
 * Impide escalamiento o secuestro de cuentas `OWNER`, auto-escalamiento o mutación cross-sucursal.
 */
export function assertStaffMutationAllowed(
  actor: { role: string; isSuperAdmin?: boolean },
  targetCurrentRole: string | null | undefined,
  requestedRole: string | null | undefined,
  details?: StaffMutationGuardDetails
): void {
  const isRoot = Boolean(actor.isSuperAdmin) || actor.role === 'OWNER';
  if (isRoot) return;

  if (targetCurrentRole === 'OWNER') {
    throw new TenantAuthError(
      'Solo un Propietario puede modificar, desactivar o cambiar la clave de otro Propietario.',
      403
    );
  }
  if (requestedRole === 'OWNER') {
    throw new TenantAuthError('Solo un Propietario puede asignar el rol Propietario (OWNER).', 403);
  }
  if (!details) return;

  if (
    details.isSelf &&
    (details.hasRoleChange ||
      details.hasCustomPermissionsUpdate ||
      details.hasAssignedStoreUpdate ||
      details.hasAccessibleStoresUpdate)
  ) {
    throw new TenantAuthError(
      'No puedes modificar tu propio rol, permisos ni alcance de sucursales.',
      403
    );
  }

  if (requestedRole) {
    const grantedPerms = ALL_TENANT_PERMISSIONS.filter((p) =>
      hasPermission(requestedRole, p, details.nextCustomPermissions)
    );
    for (const perm of grantedPerms) {
      if (!hasPermission(actor.role, perm, details.actorCustomPermissions)) {
        throw new TenantAuthError(
          `No puedes otorgar permisos que tu propio usuario no posee (${perm}).`,
          403
        );
      }
    }
  }

  if (details.actorIsGlobalStore === false) {
    const allowed = new Set(details.actorAllowedStoreIds || []);
    if (targetCurrentRole) {
      const prevStores = [
        details.targetPrevAssignedStoreId,
        ...(details.targetPrevAccessibleStoreIds || []),
      ].filter((v): v is string => Boolean(v));
      if (
        (targetCurrentRole === 'MANAGER' && prevStores.length === 0) ||
        prevStores.length === 0 ||
        prevStores.some((id) => !allowed.has(id))
      ) {
        throw new TenantAuthError(
          'No puedes modificar personal global o perteneciente a otra sucursal.',
          403
        );
      }
    }
    const nextStores = [
      details.nextAssignedStoreId,
      ...(details.nextAccessibleStoreIds || []),
    ].filter((v): v is string => Boolean(v));
    if (nextStores.length === 0 || nextStores.some((id) => !allowed.has(id))) {
      throw new TenantAuthError(
        'Debes asignar únicamente sucursales dentro de tu propio alcance.',
        403
      );
    }
  }
}

/**
 * Calcula `amount_primary` en servidor a partir del monto original y moneda reales (ignora overrides del cliente).
 */
export function computeAuthoritativeShiftMovementAmount({
  amountOriginal,
  currency,
  primaryCurrency,
  secondaryCurrency,
  serverExchangeRate,
  rateVesUsd,
  rateEurUsd,
}: {
  amountOriginal: number;
  currency: string;
  primaryCurrency: string;
  secondaryCurrency?: string | null;
  serverExchangeRate: number;
  rateVesUsd?: number | null;
  rateEurUsd?: number | null;
}): { amountPrimary: number; exchangeRateApplied: number } {
  const normCur = currency.trim().toUpperCase();
  const normPri = (primaryCurrency || 'USD').trim().toUpperCase();
  const normSec = (secondaryCurrency || normPri).trim().toUpperCase();
  const safeOriginal = Number(amountOriginal.toFixed(2));

  if (normCur === normPri) {
    return {
      amountPrimary: safeOriginal,
      exchangeRateApplied: Math.max(serverExchangeRate || 1, 0.0001),
    };
  }

  if (normCur === normSec && normSec !== normPri) {
    if (!Number.isFinite(serverExchangeRate) || serverExchangeRate <= 0) {
      throw new TenantAuthError(`No existe tasa autorizada para convertir ${normCur} a ${normPri}.`, 400);
    }
    return {
      amountPrimary: Number((safeOriginal / serverExchangeRate).toFixed(2)),
      exchangeRateApplied: serverExchangeRate,
    };
  }

  let amountPrimary: number;
  try {
    amountPrimary = convertCurrencyAmount({
      amount: safeOriginal,
      fromCurrency: normCur,
      toCurrency: normPri,
      primaryCurrency: normPri,
      secondaryCurrency: normSec,
      exchangeRate: serverExchangeRate,
      rateVesUsd,
      rateEurUsd,
      strict: true,
    });
  } catch {
    throw new TenantAuthError(
      `No existe tasa cruzada BCV autorizada para convertir ${normCur} a ${normPri}.`,
      400
    );
  }

  return {
    amountPrimary,
    exchangeRateApplied:
      amountPrimary > 0 ? Number((safeOriginal / amountPrimary).toFixed(4)) : serverExchangeRate,
  };
}
