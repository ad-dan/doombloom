'use client';

import { Moon, Sun } from 'lucide-react';
import { useCallback, useEffect } from 'react';

const STORAGE_KEY = 'color-scheme';
const LIGHT_THEME_COLOR = '#faf2e4';
const DARK_THEME_COLOR = '#131210';

type ColorScheme = 'light' | 'dark';

function readStoredScheme(): ColorScheme | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : null;
  } catch {
    return null;
  }
}

function getSystemScheme(): ColorScheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getColorSchemeMeta(): HTMLMetaElement {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.appendChild(meta);
  }
  return meta;
}

function syncThemeColorMeta(effective: ColorScheme) {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) return;
  const color = effective === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  metas.forEach((meta) => {
    meta.content = color;
  });
}

function applyScheme(stored: ColorScheme | null) {
  const meta = getColorSchemeMeta();
  meta.content = stored ?? 'light dark';
  syncThemeColorMeta(stored ?? getSystemScheme());
}

interface ThemeToggleProps {
  variant?: 'icon' | 'sidebar';
  className?: string;
}

export function ThemeToggle({ variant = 'icon', className = '' }: ThemeToggleProps) {
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      const next =
        event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : null;
      applyScheme(next);
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const handleToggle = useCallback(() => {
    const system = getSystemScheme();
    const meta = getColorSchemeMeta();
    const currentMeta = meta.content === 'light' || meta.content === 'dark' ? meta.content : null;
    const rendered: ColorScheme = currentMeta ?? readStoredScheme() ?? system;
    const target: ColorScheme = rendered === 'dark' ? 'light' : 'dark';

    if (target !== system) {
      try {
        window.localStorage.setItem(STORAGE_KEY, target);
      } catch {
        // Storage unavailable (e.g. blocked cookies/storage); still apply to document.
      }
      applyScheme(target);
    } else {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore storage removal errors.
      }
      applyScheme(null);
    }
  }, []);

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={handleToggle}
        className={`nb-sidebar-link w-full cursor-pointer bg-transparent text-left text-[var(--ink-muted)] hover:text-[var(--ink)] ${className}`}
      >
        <span className="theme-only-light w-full items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--border)] bg-[var(--surface-muted)] text-[var(--ink)]">
            <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
          </span>
          <span className="font-display min-w-0 flex-1 truncate text-sm font-extrabold tracking-tight">
            Dark mode
          </span>
          <span className="visually-hidden">Switch to dark theme</span>
        </span>

        <span className="theme-only-dark w-full items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-2 border-[var(--border)] bg-[var(--solar)] text-[var(--ink-on-accent)]">
            <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
          </span>
          <span className="font-display min-w-0 flex-1 truncate text-sm font-extrabold tracking-tight">
            Light mode
          </span>
          <span className="visually-hidden">Switch to light theme</span>
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      title="Toggle dark mode"
      className={`nb-icon-btn shrink-0 bg-[var(--surface)] hover:bg-[var(--solar)] ${className}`}
    >
      <span className="theme-only-light items-center justify-center">
        <Moon className="h-4 w-4" aria-hidden="true" />
        <span className="visually-hidden">Switch to dark theme</span>
      </span>
      <span className="theme-only-dark items-center justify-center">
        <Sun className="h-4 w-4" aria-hidden="true" />
        <span className="visually-hidden">Switch to light theme</span>
      </span>
    </button>
  );
}
