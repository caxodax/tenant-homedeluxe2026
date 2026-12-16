import React from 'react';
import { pickContrast, TENANT_DEFAULTS } from '@/lib/tenant/defaults';

export { pickContrast };

function isValidHex(hex?: string | null): hex is string {
  return Boolean(hex && /^#[0-9A-Fa-f]{6}$/.test(hex));
}

export interface TenantThemeInjectorProps {
  primaryColor?: string | null;
  secondaryColor?: string | null;
  accentColor?: string | null;
}

export function TenantThemeInjector({
  primaryColor,
  secondaryColor,
  accentColor,
}: TenantThemeInjectorProps) {
  const safePrimary = isValidHex(primaryColor) ? primaryColor : TENANT_DEFAULTS.PRIMARY_COLOR;
  const safeSecondary = isValidHex(secondaryColor) ? secondaryColor : TENANT_DEFAULTS.SECONDARY_COLOR;
  const safeAccent = isValidHex(accentColor) ? accentColor : TENANT_DEFAULTS.ACCENT_COLOR;

  const primaryContrast = pickContrast(safePrimary, safeAccent);
  const secondaryContrast = pickContrast(safeSecondary, safeAccent);

  const css = `
    :root {
      --tenant-primary: ${safePrimary};
      --tenant-contrast: ${primaryContrast};
      --tenant-primary-fg: ${primaryContrast};
      --tenant-secondary: ${safeSecondary};
      --tenant-secondary-contrast: ${secondaryContrast};
      --tenant-accent: ${safeAccent};

      /* Superficies Impeccable Culinarias con Identidad de Marca */
      --tenant-canvas-bg: #FAF7F2;
      --tenant-card-bg: #FFFFFF;
      --tenant-card-border: ${safeSecondary}1a;
      --tenant-warm-tint: ${safeAccent}26;
      --tenant-brand-title: ${safeSecondary};
    }
    .dark {
      --tenant-canvas-bg: #0F0C0A;
      --tenant-card-bg: #181310;
      --tenant-card-border: ${safeAccent}1f;
      --tenant-warm-tint: ${safePrimary}22;
      --tenant-brand-title: ${safeAccent};
    }
    .tenant-canvas {
      background-color: var(--tenant-canvas-bg) !important;
    }
    .tenant-card-surface {
      background-color: var(--tenant-card-bg) !important;
      border-color: var(--tenant-card-border) !important;
    }
    .tenant-brand-heading {
      color: var(--tenant-brand-title) !important;
    }
    .tenant-primary-bg {
      background-color: ${safePrimary} !important;
      color: ${primaryContrast} !important;
    }
    .tenant-primary-text {
      color: ${safePrimary} !important;
    }
    .tenant-primary-border {
      border-color: ${safePrimary} !important;
    }
    .tenant-primary-ring {
      --tw-ring-color: ${safePrimary} !important;
    }
    .tenant-secondary-surface {
      background-color: ${safeSecondary} !important;
      color: ${secondaryContrast} !important;
    }
    .tenant-secondary-muted {
      color: ${secondaryContrast}cc !important;
    }
    .tenant-secondary-badge {
      background-color: ${safeSecondary} !important;
      color: ${secondaryContrast} !important;
      border-color: ${safePrimary}66 !important;
    }
    .bg-lime-500:not(:disabled), .bg-lime-600:not(:disabled) {
      background-color: ${safePrimary} !important;
      color: ${primaryContrast} !important;
    }
    .bg-lime-500:not(:disabled):hover, .hover\\:bg-lime-600:not(:disabled):hover, .hover\\:bg-lime-500:not(:disabled):hover {
      filter: brightness(0.92) !important;
    }
    .text-lime-400, .text-lime-500, .text-lime-600, .text-lime-700, .text-lime-800, .dark\\:text-lime-400, .dark\\:text-lime-300 {
      color: ${safePrimary} !important;
    }
    .border-lime-500 {
      border-color: ${safePrimary} !important;
    }
    .border-lime-500\\/50, .hover\\:border-lime-500\\/50:hover, .hover\\:border-lime-500\\/60:hover, .dark\\:hover\\:border-lime-500\\/50:hover {
      border-color: ${safePrimary}88 !important;
    }
    .border-lime-500\\/40, .dark\\:hover\\:border-lime-500\\/40:hover {
      border-color: ${safePrimary}66 !important;
    }
    .border-lime-500\\/30 {
      border-color: ${safePrimary}4d !important;
    }
    .border-lime-500\\/20 {
      border-color: ${safePrimary}33 !important;
    }
    .bg-lime-500\\/10 {
      background-color: ${safePrimary}18 !important;
    }
    .bg-lime-500\\/15 {
      background-color: ${safePrimary}24 !important;
    }
    .bg-lime-500\\/20, .bg-lime-500\\/30, .dark\\:bg-lime-500\\/20, .from-lime-500\\/20 {
      background-color: ${safePrimary}30 !important;
    }
    .ring-lime-500, .ring-lime-500\\/30, .focus\\:ring-lime-500:focus, .focus\\:ring-lime-500\\/20:focus {
      --tw-ring-color: ${safePrimary} !important;
    }
    .focus\\:border-lime-500:focus {
      border-color: ${safePrimary} !important;
    }
    .group:hover .group-hover\\:bg-lime-500 {
      background-color: ${safePrimary} !important;
      color: ${primaryContrast} !important;
    }
    .group:hover .group-hover\\:text-lime-700, .group:hover .dark\\:group-hover\\:text-lime-400 {
      color: ${safePrimary} !important;
    }
  `;

  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}
