'use client';

import React, { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  bodyScrollLock,
  FOCUSABLE_SELECTOR,
  modalStack,
  resolveFocusTrapEdge,
  resolveModalDismissAction,
} from '@/lib/ui/modal-portal-logic';

const emptySubscribe = () => () => {};

interface ModalPortalProps {
  isOpen: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  backdropClassName?: string;
  containerClassName?: string;
  dialogClassName?: string;
  closeOnBackdropClick?: boolean;
  closeOnEscape?: boolean;
  mobileSheet?: boolean;
  ariaLabelledBy?: string;
  ariaLabel?: string;
  isDirty?: boolean;
  dirtyConfirmTitle?: string;
  dirtyConfirmMessage?: string;
}

export function ModalPortal({
  isOpen,
  onClose,
  children,
  backdropClassName = 'bg-black/70 backdrop-blur-xs',
  containerClassName,
  dialogClassName,
  closeOnBackdropClick = true,
  closeOnEscape = true,
  mobileSheet = true,
  ariaLabelledBy,
  ariaLabel,
  isDirty = false,
  dirtyConfirmTitle = '¿Descartar cambios sin guardar?',
  dirtyConfirmMessage = 'Tienes cambios pendientes en este formulario. Si cierras ahora, perderás los datos ingresados.',
}: ModalPortalProps) {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const contentRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);
  const isDirtyRef = useRef(isDirty);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const fallbackId = useId();
  const discardTitleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
    closeOnEscapeRef.current = closeOnEscape;
    isDirtyRef.current = isDirty;
  }, [onClose, closeOnEscape, isDirty]);

  const showDiscardPrompt = isDirty && confirmingDiscard;

  const requestDismiss = () => {
    const action = resolveModalDismissAction({
      hasOnClose: Boolean(onClose),
      isDirty,
    });
    if (action === 'confirm') {
      setConfirmingDiscard(true);
    } else if (action === 'close') {
      onClose?.();
    }
  };

  const handleDiscardAndClose = () => {
    setConfirmingDiscard(false);
    onClose?.();
  };

  // Ref-count de scroll en body, pila LIFO y trampa de foco accesible (Tab / Shift+Tab / Escape + restauración)
  useEffect(() => {
    if (!mounted || !isOpen) return;

    const modalId = Symbol(fallbackId);
    modalStack.push(modalId);
    const releaseLock = bodyScrollLock.acquire(document.body.style);
    const previousActive = document.activeElement as HTMLElement | null;

    const getVisibleFocusables = (): HTMLElement[] => {
      const container = contentRef.current;
      if (!container) return [];
      const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      return candidates.filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
    };

    const rafId = window.requestAnimationFrame(() => {
      const container = contentRef.current;
      if (!container) return;
      const activeEl = document.activeElement;
      if (!activeEl || !container.contains(activeEl)) {
        const focusables = getVisibleFocusables();
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          container.focus();
        }
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!modalStack.isTop(modalId)) return;

      if (e.key === 'Escape') {
        if (!e.defaultPrevented && closeOnEscapeRef.current) {
          const action = resolveModalDismissAction({
            hasOnClose: Boolean(onCloseRef.current),
            isDirty: isDirtyRef.current,
          });
          if (action !== 'none') {
            e.preventDefault();
            if (action === 'confirm') {
              setConfirmingDiscard(true);
            } else {
              onCloseRef.current?.();
            }
          }
        }
        return;
      }

      if (e.key !== 'Tab') return;
      const container = contentRef.current;
      if (!container) return;

      const focusables = getVisibleFocusables();
      if (focusables.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const edge = resolveFocusTrapEdge({
        isFirst: active === focusables[0],
        isLast: active === focusables[focusables.length - 1],
        containsActive: Boolean(active && container.contains(active)),
        shiftKey: e.shiftKey,
      });

      if (edge === 'first') {
        e.preventDefault();
        focusables[0].focus();
      } else if (edge === 'last') {
        e.preventDefault();
        focusables[focusables.length - 1].focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      setConfirmingDiscard(false);
      releaseLock();
      modalStack.remove(modalId);
      if (previousActive && previousActive.isConnected && typeof previousActive.focus === 'function') {
        previousActive.focus();
      }
    };
  }, [mounted, isOpen, fallbackId]);

  if (!mounted || !isOpen) return null;

  return (
    <>
      {createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={ariaLabelledBy}
          aria-label={!ariaLabelledBy ? ariaLabel : undefined}
          className={cn(
            'fixed inset-0 z-[100] overflow-y-auto overscroll-contain flex justify-center animate-in fade-in duration-150',
            mobileSheet ? 'items-end sm:items-center' : 'items-start sm:items-center',
            dialogClassName
          )}
        >
          {/* Backdrop de fondo */}
          <div
            className={cn('fixed inset-0 transition-opacity', backdropClassName)}
            onClick={closeOnBackdropClick ? requestDismiss : undefined}
            aria-hidden="true"
          />

          {/* Contenedor hijo: Bottom-Sheet táctil en móvil (<640px) y centrado modal en sm+ */}
          <div
            ref={contentRef}
            tabIndex={-1}
            className={cn(
              'relative z-10 w-full flex justify-center focus:outline-none pointer-events-none [&>*]:pointer-events-auto',
              mobileSheet
                ? 'mt-auto sm:my-auto p-0 sm:p-4 md:p-6 [&>*]:max-sm:rounded-b-none [&>*]:max-sm:rounded-t-3xl [&>*]:max-sm:max-h-[90dvh] [&>*]:max-sm:overflow-y-auto [&>*]:max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] [&>*]:max-sm:w-full [&>*]:max-sm:max-w-none [&>*]:max-sm:my-0'
                : 'my-auto p-3 sm:p-4 md:p-6',
              containerClassName
            )}
          >
            {children}
          </div>
        </div>,
        document.body
      )}
      {showDiscardPrompt && (
        <ModalPortal
          isOpen
          isDirty={false}
          onClose={() => setConfirmingDiscard(false)}
          ariaLabelledBy={discardTitleId}
          dialogClassName="z-[110]"
          mobileSheet={false}
        >
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#141416] border border-stone-200 dark:border-zinc-800 p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1.5 min-w-0">
                <h3
                  id={discardTitleId}
                  className="text-base font-black text-stone-950 dark:text-white leading-snug"
                >
                  {dirtyConfirmTitle}
                </h3>
                <p className="text-sm text-stone-600 dark:text-zinc-300 leading-relaxed">
                  {dirtyConfirmMessage}
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-stone-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmingDiscard(false)}
              >
                Seguir editando
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleDiscardAndClose}
              >
                Descartar y cerrar
              </Button>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
