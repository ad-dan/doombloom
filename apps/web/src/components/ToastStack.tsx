'use client';

import {
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { solanaExplorerTxUrl } from '@/lib/format';

export type ToastStatus = 'pending' | 'success' | 'error';

export type ToastBadgeTone = 'bloom' | 'doom' | 'pink' | 'solar' | 'sky' | 'neutral';

export interface AppToast {
  id: string;
  status: ToastStatus;
  title: string;
  description?: string | null;
  badge?: string | null;
  badgeTone?: ToastBadgeTone;
  txSig?: string | null;
  retryLabel?: string;
  onRetry?: () => void;
  createdAt: number;
}

export type CreateToastInput = Omit<AppToast, 'id' | 'createdAt'> & {
  id?: string;
};

export type UpdateToastInput = Partial<Omit<AppToast, 'id' | 'createdAt'>>;

function badgeToneClass(tone: ToastBadgeTone | undefined): string {
  switch (tone) {
    case 'bloom':
      return 'bg-[var(--bloom)] text-[var(--ink)]';
    case 'doom':
      return 'bg-[var(--doom)] text-[var(--ink)]';
    case 'pink':
      return 'bg-[var(--pink)] text-[var(--ink)]';
    case 'solar':
      return 'bg-[var(--solar)] text-[var(--ink)]';
    case 'sky':
      return 'bg-[var(--sky)] text-[var(--ink)]';
    case 'neutral':
    default:
      return 'bg-[var(--surface-muted)] text-[var(--ink)]';
  }
}

interface ToastStackProps {
  toasts: AppToast[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <section
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-3 top-16 z-50 flex flex-col gap-2.5 sm:inset-x-auto sm:top-auto sm:right-5 sm:bottom-5 sm:w-[370px]"
    >
      {toasts.map((toast) => {
        const isError = toast.status === 'error';
        const isSuccess = toast.status === 'success';
        const isPending = toast.status === 'pending';

        return (
          <div
            key={toast.id}
            role={isError ? 'alert' : 'status'}
            aria-live={isError ? 'assertive' : 'polite'}
            className={`nb-card-sm nb-enter pointer-events-auto p-3.5 text-xs shadow-[4px_4px_0_#141414] transition-colors ${
              isError
                ? 'bg-[var(--doom-soft)] text-[#7f1d1d]'
                : isSuccess
                  ? 'bg-[var(--bloom-soft)] text-[#14532d]'
                  : 'bg-[var(--surface)] text-[var(--ink)]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 shrink-0" aria-hidden="true">
                {isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--ink)]" />
                ) : isSuccess ? (
                  <CheckCircle2 className="h-4 w-4 text-[#15803d]" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-[#991b1b]" />
                )}
              </span>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {toast.badge && (
                    <span
                      className={`inline-flex items-center rounded-full border-[1.5px] border-[#141414] px-2 py-0.5 font-mono text-[10px] font-extrabold leading-none uppercase ${badgeToneClass(
                        toast.badgeTone,
                      )}`}
                    >
                      {toast.badge}
                    </span>
                  )}
                  <p className="min-w-0 flex-1 font-extrabold leading-snug">{toast.title}</p>
                </div>

                {toast.description && (
                  <p
                    className={`break-words text-[11px] font-semibold leading-snug ${
                      isError
                        ? 'text-[#7f1d1d]/90'
                        : isSuccess
                          ? 'text-[#14532d]/90'
                          : 'text-[var(--ink-muted)]'
                    }`}
                  >
                    {toast.description}
                  </p>
                )}

                {(toast.txSig || (isError && toast.onRetry)) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {toast.txSig && (
                      <a
                        href={solanaExplorerTxUrl(toast.txSig)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-[#141414] bg-[var(--surface)] px-2.5 py-0.5 font-mono text-[11px] font-extrabold text-[var(--ink)] no-underline hover:bg-[var(--solar)]"
                      >
                        View Tx
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}

                    {isError && toast.onRetry && (
                      <button
                        type="button"
                        onClick={() => {
                          onDismiss(toast.id);
                          toast.onRetry?.();
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border-[1.5px] border-[#141414] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--ink)] hover:bg-[var(--solar)]"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>{toast.retryLabel ?? 'Retry'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss notification"
                className="shrink-0 cursor-pointer rounded-full p-1 text-current/70 hover:bg-black/10 hover:text-current"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
