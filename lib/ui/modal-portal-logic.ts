export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface BodyStyleLike {
  overflow: string;
}

/**
 * Ref-count global para bloquear scroll del `<body>` sin pisarse entre modales/drawers anidados.
 */
export function createBodyScrollLockManager() {
  let lockCount = 0;
  let savedOverflow = '';

  return {
    acquire(style: BodyStyleLike): () => void {
      if (lockCount === 0) {
        savedOverflow = style.overflow;
        style.overflow = 'hidden';
      }
      lockCount += 1;

      let released = false;
      return () => {
        if (released) return;
        released = true;
        lockCount = Math.max(0, lockCount - 1);
        if (lockCount === 0) {
          style.overflow = savedOverflow;
        }
      };
    },
    getCount(): number {
      return lockCount;
    },
  };
}

export const bodyScrollLock = createBodyScrollLockManager();

/**
 * Pila LIFO de modales activos para que `Escape` y `Tab` afecten únicamente al modal superior.
 */
export function createModalStack() {
  const stack: symbol[] = [];

  return {
    push(id: symbol): void {
      if (!stack.includes(id)) {
        stack.push(id);
      }
    },
    remove(id: symbol): void {
      const idx = stack.lastIndexOf(id);
      if (idx !== -1) {
        stack.splice(idx, 1);
      }
    },
    isTop(id: symbol): boolean {
      return stack.length > 0 && stack[stack.length - 1] === id;
    },
    size(): number {
      return stack.length;
    },
  };
}

export const modalStack = createModalStack();

/**
 * Determina el salto cíclico del Tab dentro de un diálogo accesible cuando alcanza un extremo.
 */
export function resolveFocusTrapEdge(opts: {
  isFirst: boolean;
  isLast: boolean;
  containsActive: boolean;
  shiftKey: boolean;
}): 'first' | 'last' | null {
  if (!opts.containsActive) {
    return opts.shiftKey ? 'last' : 'first';
  }
  if (opts.shiftKey && opts.isFirst) {
    return 'last';
  }
  if (!opts.shiftKey && opts.isLast) {
    return 'first';
  }
  return null;
}

/**
 * Resuelve la acción al intentar descartar un modal vía Escape o backdrop considerando `isDirty`.
 */
export function resolveModalDismissAction(opts: {
  hasOnClose: boolean;
  isDirty: boolean;
}): 'none' | 'confirm' | 'close' {
  if (!opts.hasOnClose) return 'none';
  return opts.isDirty ? 'confirm' : 'close';
}
