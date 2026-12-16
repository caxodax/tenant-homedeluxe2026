'use client';

import { useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import type {
  ApptQuestionDTO,
  ApptServiceDTO,
  PublicLandingMode,
} from '@/lib/plugins/appointments-booking';

export interface AppointmentsPortalConfig {
  public_landing_mode: PublicLandingMode;
  specialty_label: string;
  specialist_label: string;
  default_hold_minutes: number;
  default_cancel_window_hours: number;
  allow_public_cancellation: boolean;
  public_intro_title: string;
  public_intro_subtitle: string;
  whatsapp_confirmation_template: string;
  whatsapp_reminder_template: string;
}

export interface AppointmentsPortalTabProps {
  slug: string;
  saving: boolean;
  config: AppointmentsPortalConfig;
  services: ApptServiceDTO[];
  questions: ApptQuestionDTO[];
  onPostEntity: (payload: Record<string, unknown>, okMsg: string) => Promise<void>;
  onRequestDelete: (target: { entity: string; id: string; label: string }) => void;
}

export function AppointmentsPortalTab({
  slug,
  saving,
  config,
  services,
  questions,
  onPostEntity,
  onRequestDelete,
}: AppointmentsPortalTabProps) {
  const [cfgDraft, setCfgDraft] = useState<AppointmentsPortalConfig>(config);
  const [qForm, setQForm] = useState({
    service_id: '',
    question_text: '',
    field_type: 'TEXT' as 'TEXT' | 'TEXTAREA' | 'BOOLEAN',
    is_required: false,
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
        <h2 className="font-bold text-sm">Modo de Vitrina Pública & Plantillas WhatsApp</h2>
        <div className="space-y-2">
          <label className="text-xs font-bold text-stone-600 dark:text-zinc-300">
            Comportamiento de `/t/{slug}`
          </label>
          <select
            aria-label="Modo de vitrina pública"
            value={cfgDraft.public_landing_mode}
            onChange={(e) =>
              setCfgDraft((c) => ({ ...c, public_landing_mode: e.target.value as PublicLandingMode }))
            }
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            <option value="HYBRID">Híbrido (Tienda de productos + Botón Agendar Cita)</option>
            <option value="BOOKING">Solo Servicios (Abre directo el portal de Citas y Consulta)</option>
            <option value="CATALOG">Solo Tienda (Portal de citas accesible por enlace /book)</option>
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="text-[11px] font-semibold text-stone-500">Etiqueta Categoría</label>
            <input
              type="text"
              value={cfgDraft.specialty_label}
              onChange={(e) => setCfgDraft((c) => ({ ...c, specialty_label: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold text-stone-500">Etiqueta Profesional</label>
            <input
              type="text"
              value={cfgDraft.specialist_label}
              onChange={(e) => setCfgDraft((c) => ({ ...c, specialist_label: e.target.value }))}
              className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
            />
          </div>
        </div>
        <div>
          <label className="text-[11px] font-semibold text-stone-500">Plantilla WhatsApp Confirmación</label>
          <textarea
            rows={3}
            value={cfgDraft.whatsapp_confirmation_template}
            onChange={(e) =>
              setCfgDraft((c) => ({ ...c, whatsapp_confirmation_template: e.target.value }))
            }
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-xs"
          />
        </div>
        <div>
          <label className="text-[11px] font-semibold text-stone-500">Plantilla WhatsApp Recordatorio</label>
          <textarea
            rows={3}
            value={cfgDraft.whatsapp_reminder_template}
            onChange={(e) =>
              setCfgDraft((c) => ({ ...c, whatsapp_reminder_template: e.target.value }))
            }
            className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-xs"
          />
        </div>
        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={cfgDraft.allow_public_cancellation}
            onChange={(e) =>
              setCfgDraft((c) => ({ ...c, allow_public_cancellation: e.target.checked }))
            }
            className="accent-emerald-600"
          />
          Permitir al cliente cancelar desde &quot;Consultar mi Cita&quot; (respetando ventana horaria)
        </label>
        <button
          type="button"
          disabled={saving}
          onClick={() =>
            onPostEntity({ entity: 'config', config: cfgDraft }, 'Configuración guardada')
          }
          className="w-full min-h-11 sm:min-h-0 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
        >
          <Check className="w-4 h-4" /> Guardar Configuración General
        </button>
      </div>

      <div className="rounded-2xl border border-stone-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
        <h2 className="font-bold text-sm">Preguntas Previas / Triaje</h2>
        <select
          aria-label="Servicio para pregunta previa"
          value={qForm.service_id}
          onChange={(e) => setQForm((f) => ({ ...f, service_id: e.target.value }))}
          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
        >
          <option value="">Aplica a todos los servicios</option>
          {services.map((sv) => (
            <option key={sv.id} value={sv.id}>
              {sv.name}
            </option>
          ))}
        </select>
        <input
          type="text"
          aria-label="Texto de la pregunta previa"
          placeholder="Ej. Motivo de consulta o alergias conocidas"
          value={qForm.question_text}
          onChange={(e) => setQForm((f) => ({ ...f, question_text: e.target.value }))}
          className="w-full rounded-xl border border-stone-200 dark:border-zinc-700 bg-transparent px-3 py-2 text-base sm:text-sm"
        />
        <div className="flex items-center justify-between gap-3">
          <select
            aria-label="Tipo de respuesta"
            value={qForm.field_type}
            onChange={(e) =>
              setQForm((f) => ({
                ...f,
                field_type: e.target.value as 'TEXT' | 'TEXTAREA' | 'BOOLEAN',
              }))
            }
            className="rounded-xl border border-stone-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-stone-900 dark:text-zinc-100 px-3 py-2 text-base sm:text-sm"
          >
            <option value="TEXT">Texto corto</option>
            <option value="TEXTAREA">Texto largo</option>
            <option value="BOOLEAN">Sí / No</option>
          </select>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={qForm.is_required}
              onChange={(e) => setQForm((f) => ({ ...f, is_required: e.target.checked }))}
              className="accent-emerald-600"
            />
            Obligatoria
          </label>
        </div>
        <button
          type="button"
          disabled={saving || !qForm.question_text.trim()}
          onClick={async () => {
            await onPostEntity(
              { entity: 'question', ...qForm, service_id: qForm.service_id || null },
              'Pregunta guardada'
            );
            setQForm((f) => ({ ...f, question_text: '' }));
          }}
          className="w-full min-h-11 sm:min-h-0 py-2 rounded-xl bg-stone-900 dark:bg-white dark:text-zinc-900 text-white text-xs font-bold"
        >
          Agregar Pregunta
        </button>
        <div className="divide-y divide-stone-100 dark:divide-zinc-800 max-h-56 overflow-y-auto">
          {questions.map((q) => (
            <div key={q.id} className="py-2 flex items-center justify-between text-xs">
              <span>
                {q.question_text} {q.is_required ? '(Obligatoria)' : ''}
              </span>
              <button
                type="button"
                onClick={() =>
                  onRequestDelete({ entity: 'question', id: q.id, label: `pregunta "${q.question_text}"` })
                }
                aria-label={`Eliminar pregunta ${q.question_text}`}
                className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center text-rose-600 p-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
