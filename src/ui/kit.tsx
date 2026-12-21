// Small Swiggy-style UI primitives shared by every screen.
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertCircle, Star, UtensilsCrossed, X } from 'lucide-react';

export function VegMark({ veg, size = 14 }: { veg: boolean | null | undefined; size?: number }) {
  if (veg == null) return null;
  const c = veg ? 'var(--color-veg)' : 'var(--color-nonveg)';
  return (
    <span aria-label={veg ? 'Veg' : 'Non-veg'} title={veg ? 'Veg' : 'Non-veg'} className="inline-flex shrink-0 items-center justify-center rounded-[3px] border-[1.5px]" style={{ width: size, height: size, borderColor: c }}>
      {veg
        ? <span className="rounded-full" style={{ width: size * 0.45, height: size * 0.45, background: c }} />
        : <span style={{ width: 0, height: 0, borderLeft: `${size * 0.26}px solid transparent`, borderRight: `${size * 0.26}px solid transparent`, borderBottom: `${size * 0.45}px solid ${c}` }} />}
    </span>
  );
}

export function Rating({ value, count }: { value: number | null | undefined; count?: string | null }) {
  if (value == null) return <span className="text-xs text-mute">New</span>;
  return (
    <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-ink-2">
      <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-good"><Star size={10} className="fill-white text-white" /></span>
      {value.toFixed(1)}{count ? <span className="font-medium text-mute">({count})</span> : null}
    </span>
  );
}

export function Chip({ active, children, onClick, disabled, title }: { active?: boolean; children: ReactNode; onClick?: () => void; disabled?: boolean; title?: string }) {
  return (
    <button type="button" title={title} disabled={disabled} onClick={onClick}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors ${active ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink-2 hover:border-mute'} disabled:opacity-40`}>
      {children}
    </button>
  );
}

export function Button({ variant = 'primary', className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'outline' | 'dark' }) {
  const styles = {
    primary: 'bg-swiggy text-white hover:bg-swiggy-dark shadow-[0_4px_12px_rgba(255,82,0,0.25)]',
    dark: 'bg-ink text-white hover:bg-black',
    outline: 'border border-line bg-white text-ink hover:border-mute',
    ghost: 'text-swiggy hover:bg-swiggy-soft',
  }[variant];
  return (
    <button {...rest} className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-bold transition-colors disabled:opacity-50 ${styles} ${className}`}>
      {children}
    </button>
  );
}

export function Img({ src, alt, className = '' }: { src?: string; alt: string; className?: string }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) {
    return <div aria-hidden className={`flex items-center justify-center bg-wash text-mute ${className}`}><UtensilsCrossed size={22} /></div>;
  }
  return <img src={src} alt={alt} loading="lazy" onError={() => setBad(true)} className={`object-cover ${className}`} />;
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton rounded-xl ${className}`} />;
}

export function Empty({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {icon && <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-wash text-mute">{icon}</div>}
      <p className="text-[17px] font-bold text-ink">{title}</p>
      {body && <div className="mt-1 max-w-sm text-sm text-mute">{body}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[#F7C9CF] bg-[#FFF5F6] p-3 text-sm text-[#A3192B]">
      <AlertCircle size={18} className="mt-0.5 shrink-0" />
      <div className="flex-1">{children}</div>
      {onRetry && <button onClick={onRetry} className="font-bold underline">Retry</button>}
    </div>
  );
}

export function InfoNote({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'orange' | 'green' }) {
  const t = { neutral: 'bg-wash text-ink-2', orange: 'bg-swiggy-soft text-[#8A3300]', green: 'bg-good-soft text-[#0B6B4C]' }[tone];
  return <div className={`rounded-xl px-3 py-2.5 text-[13px] leading-snug ${t}`}>{children}</div>;
}

/** Bottom sheet on phones, centred dialog on wider screens. */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center" role="dialog" aria-modal="true">
      <button aria-label="Close" className="anim-fade absolute inset-0 bg-black/45" onClick={onClose} />
      <div className="anim-sheet relative flex max-h-[88vh] w-full flex-col rounded-t-3xl bg-white shadow-[var(--shadow-sheet)] md:max-w-lg md:rounded-3xl">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line md:hidden" />
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-3">
          <div className="text-[18px] font-extrabold text-ink">{title}</div>
          <button onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full bg-wash"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-5 pb-4">{children}</div>
        {footer && <div className="safe-bottom border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="text-[19px] font-extrabold tracking-[-0.01em] text-ink md:text-[21px]">{children}</h2>
      {right}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? 'bg-good' : 'bg-[#C9CAD2]'}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  );
}

export function Spinner({ size = 18 }: { size?: number }) {
  return <span aria-hidden className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent" style={{ width: size, height: size }} />;
}
