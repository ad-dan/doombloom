'use client';

import { Moon, Sun } from 'lucide-react';
import { useCallback, useEffect } from 'react';

const STORAGE_KEY = 'color-scheme';
const LIGHT_THEME_COLOR = '#faf2e4';
const DARK_THEME_COLOR = '#131210';

type ColorScheme = 'light' | 'dark';

function readStoredScheme(): ColorScheme {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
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

function syncThemeColorMeta(scheme: ColorScheme) {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) return;
  const color = scheme === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  metas.forEach((meta) => {
    meta.content = color;
  });
}

function applyScheme(scheme: ColorScheme) {
  const meta = getColorSchemeMeta();
  meta.content = scheme;
  syncThemeColorMeta(scheme);
}

interface ThemeToggleProps {
  variant?: 'icon' | 'sidebar';
  className?: string;
}

export function ThemeToggle({ variant = 'icon', className = '' }: ThemeToggleProps) {
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      applyScheme(event.newValue === 'dark' ? 'dark' : 'light');
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const handleToggle = useCallback(() => {
    const meta = getColorSchemeMeta();
    const rendered: ColorScheme =
      meta.content === 'dark'
        ? 'dark'
        : meta.content === 'light'
          ? 'light'
          : readStoredScheme();
    const target: ColorScheme = rendered === 'dark' ? 'light' : 'dark';

    if (target === 'dark') {
      try {
        window.localStorage.setItem(STORAGE_KEY, 'dark');
      } catch {
        // Storage unavailable; still apply to document.
      }
      applyScheme('dark');
    } else {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Ignore storage removal errors.
      }
      applyScheme('light');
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
