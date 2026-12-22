'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Lock, Mail, Store, ShieldCheck, ArrowRight, Loader2, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ThemeToggle } from '@/components/theme-toggle';
import { pickContrast } from '@/lib/tenant/defaults';
import { sanitizeNextPath } from '@/lib/auth/safe-redirect';

interface LoginCardProps {
  slug?: string;
  businessName: string;
  logoUrl?: string | null;
  primaryColor?: string | null;
  subtitle?: string;
  nextPath?: string;
}

export function LoginCard({
  slug,
  businessName,
  logoUrl,
  primaryColor,
  subtitle,
  nextPath,
}: LoginCardProps) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          slug: slug || undefined,
          totpCode: totpCode.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'MFA_REQUIRED') {
          setMfaRequired(true);
        }
        throw new Error(data.error || 'No se pudo iniciar sesión');
      }
      toast.success('Bienvenido', {
        description: `Sesión iniciada como ${data.staff?.full_name || data.user?.full_name || email}`,
      });
      const defaultTarget = data.redirectTo || (slug ? `/t/${slug}/admin` : '/');
      const target = nextPath
        ? sanitizeNextPath(nextPath, defaultTarget, slug ? `/t/${slug}/` : undefined)
        : defaultTarget;
      router.push(target);
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de autenticación';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#FAF8F5] dark:bg-[#0D0D0E] flex flex-col items-center justify-center p-4 pt-[calc(4.5rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] relative transition-colors duration-200">
      {/* Botón minimalista de modo claro/oscuro en esquina superior derecha */}
      <div className="fixed sm:absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-4 z-10 flex items-center gap-2">
        {slug && (
          <Link
            href={`/t/${slug}`}
            className="min-h-11 sm:min-h-9 text-xs font-bold text-stone-700 dark:text-zinc-300 hover:text-stone-950 dark:hover:text-white px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200/70 dark:bg-zinc-800/80 dark:hover:bg-zinc-700/80 border border-stone-200/80 dark:border-zinc-700/80 transition-colors inline-flex items-center gap-1.5"
          >
            <Store className="w-3.5 h-3.5" />
<<<<<<< ours
            <span className="hidden sm:inline">Ir a Vitrina</span>
            <span className="sm:hidden">Vitrina</span>
=======
            <span className="hidden sm:inline">Ir al Catálogo</span>
            <span className="sm:hidden">Catálogo</span>
>>>>>>> theirs
          </Link>
        )}
        <ThemeToggle />
      </div>

      <div
        className="w-full max-w-md rounded-3xl bg-white dark:bg-[#141416] border border-stone-200/80 dark:border-zinc-800 p-7 sm:p-9 shadow-[0_4px_30px_-4px_rgba(0,0,0,0.06)] dark:shadow-none space-y-6"
        style={primaryColor ? { borderTop: `4px solid ${primaryColor}` } : undefined}
      >
        <div className="text-center space-y-3">
          {logoUrl ? (
            <div className="h-16 max-w-[200px] mx-auto flex items-center justify-center overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={logoUrl}
                alt={businessName}
                className="max-h-16 max-w-full object-contain"
              />
            </div>
          ) : (
            <div
              className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center shadow-xs"
              style={{
                backgroundColor: primaryColor ? `${primaryColor}20` : 'rgba(132,204,22,0.15)',
                color: primaryColor || '#84cc16',
              }}
            >
              {slug ? <Store className="w-7 h-7" /> : <ShieldCheck className="w-7 h-7" />}
            </div>
          )}

          <div>
            <h1 className="text-2xl font-black text-stone-950 dark:text-white tracking-tight">
              {businessName}
            </h1>
            <p className="text-xs text-stone-600 dark:text-zinc-400 font-medium mt-1">
              {subtitle ||
                (slug
                  ? 'Inicia sesión con tu cuenta de staff para acceder al Panel o POS'
                  : 'Portal Super Admin · Gobernanza MarketOS')}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="login-email" className="text-[11px] font-bold uppercase tracking-wider text-stone-700 dark:text-zinc-300 block">
              Correo Electrónico
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <Input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={slug ? `usuario@${slug}.com` : 'admin@marketos.app'}
                className="min-h-11 pl-9 text-base sm:text-sm bg-stone-50 dark:bg-zinc-900/60 border-stone-200 dark:border-zinc-700/80 text-stone-950 dark:text-white rounded-xl focus:border-stone-400"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="login-password" className="text-[11px] font-bold uppercase tracking-wider text-stone-700 dark:text-zinc-300 block">
              Contraseña
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="min-h-11 pl-9 pr-12 text-base sm:text-sm bg-stone-50 dark:bg-zinc-900/60 border-stone-200 dark:border-zinc-700/80 text-stone-950 dark:text-white rounded-xl focus:border-stone-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                className="min-w-11 min-h-11 absolute right-0 top-1/2 -translate-y-1/2 inline-flex items-center justify-center text-stone-500 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer rounded-r-xl"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {mfaRequired && (
            <div className="space-y-1.5">
              <label htmlFor="login-totp" className="text-[11px] font-bold uppercase tracking-wider text-stone-700 dark:text-zinc-300 block">
                Código MFA (6 dígitos)
              </label>
              <div className="relative">
                <ShieldCheck className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <Input
                  id="login-totp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="min-h-11 pl-9 text-base tracking-widest bg-stone-50 dark:bg-zinc-900/60 border-stone-200 dark:border-zinc-700/80 text-stone-950 dark:text-white rounded-xl focus:border-stone-400"
                />
              </div>
            </div>
          )}

          <Button
            type="submit"
            disabled={submitting}
            style={
              primaryColor
                ? { backgroundColor: primaryColor, color: pickContrast(primaryColor) }
                : undefined
            }
            className="w-full min-h-11 font-bold text-sm rounded-xl shadow-xs cursor-pointer transition-transform active:scale-[0.99]"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Verificando acceso...
              </>
            ) : (
              <>
                <span>Ingresar al Sistema</span>
                <ArrowRight className="w-4 h-4 ml-2" />
              </>
            )}
          </Button>
        </form>

        {slug && (
          <div className="pt-2 border-t border-stone-100 dark:border-zinc-800 text-center">
            <Link
              href={`/t/${slug}`}
              className="min-h-11 inline-flex items-center justify-center px-3 text-xs font-semibold text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-white transition-colors"
            >
              ← Volver al catálogo digital de {businessName}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
