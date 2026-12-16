'use client';

import { useState } from 'react';
import { X, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ModalPortal } from '@/components/ui/modal-portal';
import { getCurrencySymbol } from '@/lib/utils';
import {
  type Employee,
  type PaymentFrequency,
  type StaffProfile,
} from '../payroll-types';

const BASE_PAYROLL_DEPARTMENTS = [
  'Ventas',
  'Operaciones',
  'Administración',
  'Producción',
  'Logística',
] as const;

export function EmployeeFormModal({
  slug,
  employee,
  staffProfiles,
  primaryCurrency = 'USD',
  onClose,
  onSuccess,
}: {
  slug: string;
  employee: Employee | null;
  staffProfiles: StaffProfile[];
  primaryCurrency?: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const primarySymbol = getCurrencySymbol(primaryCurrency);
  const isEditing = Boolean(employee);
  const [firstName, setFirstName] = useState(employee?.first_name || '');
  const [lastName, setLastName] = useState(employee?.last_name || '');
  const [idDocument, setIdDocument] = useState(employee?.id_document || '');
  const [jobTitle, setJobTitle] = useState(employee?.job_title || '');
  const [department, setDepartment] = useState(employee?.department || 'Ventas');
  const [baseSalaryPrimary, setBaseSalaryPrimary] = useState(employee ? employee.base_salary_primary.toString() : '40.00');
  const [frequency, setFrequency] = useState<PaymentFrequency>(employee?.payment_frequency || 'BIWEEKLY');
  const [phone, setPhone] = useState(employee?.phone || '');
  const [bankName, setBankName] = useState(employee?.bank_name || '');
  const [bankAccountNumber, setBankAccountNumber] = useState(employee?.bank_account_number || '');
  const [mobilePhone, setMobilePhone] = useState(employee?.mobile_payment_phone || '');
  const [staffId, setStaffId] = useState<string>(employee?.staff_id || '');
  const [isActive, setIsActive] = useState<boolean>(employee ? employee.is_active : true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const url = `/api/admin/${slug}/payroll/employees`;
      const method = isEditing ? 'PUT' : 'POST';
      const bodyPayload = {
        ...(isEditing ? { id: employee?.id } : {}),
        first_name: firstName,
        last_name: lastName,
        id_document: idDocument,
        job_title: jobTitle,
        department,
        base_salary_primary: parseFloat(baseSalaryPrimary) || 0,
        payment_frequency: frequency,
        phone: phone || null,
        bank_name: bankName || null,
        bank_account_number: bankAccountNumber || null,
        mobile_payment_phone: mobilePhone || null,
        staff_id: staffId || null,
        is_active: isActive,
      };

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al guardar colaborador');
      }
      onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al guardar colaborador');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalPortal
      isOpen={true}
      onClose={() => !loading && onClose()}
      closeOnBackdropClick={!loading}
      closeOnEscape={!loading}
      backdropClassName="bg-black/50 backdrop-blur-sm"
    >
      <div className="bg-white dark:bg-[#18181b] rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-stone-200 dark:border-zinc-800 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-stone-200 dark:border-zinc-800">
          <h3 className="font-bold text-lg text-stone-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-5 h-5 text-rose-600" />
            {isEditing ? 'Editar Colaborador' : 'Nuevo Colaborador'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar formulario de colaborador"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-zinc-200 min-w-11 min-h-11 -mr-2 flex items-center justify-center rounded-xl shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="emp-first-name" className="text-xs">Nombre *</Label>
              <Input
                id="emp-first-name"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Carlos"
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
            <div>
              <Label htmlFor="emp-last-name" className="text-xs">Apellido *</Label>
              <Input
                id="emp-last-name"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Pérez"
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="emp-id-document" className="text-xs">Documento de Identidad *</Label>
              <Input
                id="emp-id-document"
                required
                value={idDocument}
                onChange={(e) => setIdDocument(e.target.value)}
                placeholder="ID / Doc. 18765432"
                className="mt-1 rounded-xl sm:text-xs font-mono font-medium"
              />
            </div>
            <div>
              <Label htmlFor="emp-phone" className="text-xs">Teléfono / WhatsApp</Label>
              <Input
                id="emp-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0414-1234567"
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="emp-job-title" className="text-xs">Cargo *</Label>
              <Input
                id="emp-job-title"
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Ventas / Asesor"
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
            <div>
              <Label htmlFor="emp-department" className="text-xs">Departamento</Label>
              <select
                id="emp-department"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full mt-1 h-11 sm:h-10 bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-base sm:text-xs"
              >
                {!BASE_PAYROLL_DEPARTMENTS.includes(department as (typeof BASE_PAYROLL_DEPARTMENTS)[number]) && department.trim() && (
                  <option value={department}>{department}</option>
                )}
                {BASE_PAYROLL_DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept === 'Producción' ? 'Producción / Operaciones Técnicas' : dept}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="emp-base-salary" className="text-xs">
                Sueldo Base ({primarySymbol} {primaryCurrency}) *
              </Label>
              <Input
                id="emp-base-salary"
                required
                type="number"
                step="0.01"
                value={baseSalaryPrimary}
                onChange={(e) => setBaseSalaryPrimary(e.target.value)}
                className="mt-1 rounded-xl sm:text-xs font-mono font-semibold"
              />
            </div>
            <div>
              <Label htmlFor="emp-frequency" className="text-xs">Frecuencia de Pago</Label>
              <select
                id="emp-frequency"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as PaymentFrequency)}
                className="w-full mt-1 h-11 sm:h-10 bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-base sm:text-xs"
              >
                <option value="BIWEEKLY">Quincenal (15 días)</option>
                <option value="WEEKLY">Semanal (7 días)</option>
                <option value="MONTHLY">Mensual (30 días)</option>
              </select>
            </div>
          </div>

          <div>
            <Label htmlFor="emp-staff-id" className="text-xs">Vincular a Usuario del Sistema (Opcional)</Label>
            <select
              id="emp-staff-id"
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
              className="w-full mt-1 h-11 sm:h-10 bg-white dark:bg-zinc-900 border border-stone-200 dark:border-zinc-800 rounded-xl px-3 py-2 text-base sm:text-xs"
            >
              <option value="">Ninguno (Obrero / Colaborador sin acceso a panel)</option>
              {staffProfiles.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.full_name} ({sp.email}) — Rol: {sp.role}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-stone-100 dark:border-zinc-800">
            <div>
              <Label htmlFor="emp-bank-name" className="text-xs">Banco</Label>
              <Input
                id="emp-bank-name"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="Banesco / Mercantil"
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
            <div>
              <Label htmlFor="emp-mobile-phone" className="text-xs">Teléfono Pago Móvil</Label>
              <Input
                id="emp-mobile-phone"
                value={mobilePhone}
                onChange={(e) => setMobilePhone(e.target.value)}
                placeholder="0414-0000000"
                className="mt-1 rounded-xl sm:text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="emp-bank-account" className="text-xs">N° de Cuenta Bancaria</Label>
              <Input
                id="emp-bank-account"
                value={bankAccountNumber}
                onChange={(e) => setBankAccountNumber(e.target.value)}
                placeholder="0134-0000-00-0000000000"
                maxLength={40}
                className="mt-1 rounded-xl sm:text-xs font-mono"
              />
            </div>
          </div>

          {isEditing && (
            <div className="flex items-center gap-2.5 min-h-11 pt-2">
              <input
                type="checkbox"
                id="is_active_emp"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-stone-300 text-rose-600 focus:ring-rose-500"
              />
              <label htmlFor="is_active_emp" className="text-xs font-medium text-stone-700 dark:text-zinc-300 cursor-pointer">
                Colaborador activo en nómina
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-zinc-800">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-xl text-xs">
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition"
            >
              {loading ? 'Guardando...' : isEditing ? 'Guardar Cambios' : 'Crear Colaborador'}
            </Button>
          </div>
        </form>
      </div>
    </ModalPortal>
  );
}
