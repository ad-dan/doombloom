'use client';

import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Bot,
  Briefcase,
  Flame,
  HeartHandshake,
  Menu,
  MessageSquareText,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppState } from '@/components/AppContext';
import { BrandDuoAvatar, DaisyDoodle } from '@/components/Mascots';
import { WalletModal } from '@/components/WalletModal';
import {
  formatUsd,
  solanaExplorerAddressUrl,
  solanaExplorerTxUrl,
  truncateAddress,
} from '@/lib/format';
import { isActiveConvictionLifecycle, summarizeConviction } from '@/lib/positions';
import { formatDevnetMismatchMessage } from '@/lib/solana';

interface NavItem {
  id: 'thesis' | 'doblo' | 'stan' | 'portfolio' | 'agents' | 'rep' | 'docs';
  href: string;
  label: string;
  activeBg: string;
  badge?: string;
  liveDot?: boolean;
  secondary?: boolean;
}

function isNavCurrent(item: NavItem, pathname: string): boolean {
  if (item.id === 'thesis') return pathname === '/thesis' || pathname.startsWith('/thesis/');
  if (item.id === 'doblo') return pathname === '/doblo' || pathname.startsWith('/doblo/');
  if (item.id === 'stan') return pathname === '/stan' || pathname.startsWith('/stan/');
  if (item.id === 'portfolio') {
    return (
      pathname === '/positions' ||
      pathname.startsWith('/positions/') ||
      pathname === '/portfolio'
    );
  }
  if (item.id === 'rep') return pathname === '/rep' || pathname.startsWith('/rep/');
  if (item.id === 'docs') return pathname === '/docs' || pathname.startsWith('/docs/');
  return pathname === '/agents' || pathname.startsWith('/agents/');
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isLanding = pathname === '/';
  const drawerId = useId();
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const openBtnRef = useRef<HTMLButtonElement | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);

  const {
    adminMode,
    toggleAdminMode,
    walletAddress,
    isDemoWallet,
    walletDevnetStatus,
    setWalletDialogOpen,
    depositBalance,
    fundingNotice,
    clearFundingNotice,
    theses,
    positions,
    stanPositions,
    health,
    snapshotError,
  } = useAppState();

  const openPositionsCount = useMemo(() => {
    if (!walletAddress) return 0;
    return theses
      .filter((t) => t.user_address === walletAddress)
      .filter((t) => isActiveConvictionLifecycle(summarizeConviction(t, positions).lifecycle))
      .length;
  }, [positions, theses, walletAddress]);

  const activeStanTopicsCount = useMemo(() => {
    if (!walletAddress) return 0;
    const topics = new Set(
      stanPositions
        .filter((s) => s.wallet_address === walletAddress && s.status === 'ACTIVE')
        .map((s) => s.topic.trim().toLowerCase()),
    );
    return topics.size;
  }, [stanPositions, walletAddress]);

  const navItems: NavItem[] = useMemo(
    () => [
      {
        id: 'thesis',
        href: '/thesis',
        label: 'Thesis',
        activeBg: 'bg-[var(--solar)]',
      },
      {
        id: 'doblo',
        href: '/doblo',
        label: 'Doblo',
        activeBg: 'bg-[var(--bloom)]',
      },
      {
        id: 'stan',
        href: '/stan',
        label: 'Stan',
        activeBg: 'bg-[var(--pink)]',
        badge: activeStanTopicsCount > 0 ? String(activeStanTopicsCount) : undefined,
      },
      {
        id: 'portfolio',
        href: '/positions',
        label: 'Portfolio',
        activeBg: 'bg-[var(--sky)]',
        badge: openPositionsCount > 0 ? String(openPositionsCount) : undefined,
      },
      {
        id: 'agents',
        href: '/agents',
        label: 'Activity',
        activeBg: 'bg-[var(--lilac)]',
        liveDot: Boolean(health?.ok),
        secondary: true,
      },
      {
        id: 'rep',
        href: '/rep',
        label: 'Resolvers',
        activeBg: 'bg-[var(--peach)]',
        secondary: true,
      },
      {
        id: 'docs',
        href: '/docs',
        label: 'Docs',
        activeBg: 'bg-[var(--solar)]',
        secondary: true,
      },
    ],
    [activeStanTopicsCount, health?.ok, openPositionsCount],
  );

  const primaryItems = navItems.filter((item) => !item.secondary);
  const secondaryItems = navItems.filter((item) => item.secondary);

  const renderNavIcon = (id: NavItem['id']) => {
    switch (id) {
      case 'thesis':
        return <MessageSquareText className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'doblo':
        return <Flame className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'stan':
        return <HeartHandshake className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'portfolio':
        return <Briefcase className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'rep':
        return <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'docs':
        return <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'agents':
      default:
        return <Bot className="h-4 w-4 shrink-0" aria-hidden="true" />;
    }
  };

  const openDrawer = useCallback(async () => {
    const dialog = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;

    if (!dialog.open) {
      dialog.showModal();
    }

    const supportsInitialTarget =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('scroll-initial-target', 'nearest');

    if (!supportsInitialTarget) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' as ScrollBehavior });
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    }

    scroller.scrollTo({ left: 0, behavior: 'auto' });
  }, []);

  const closeDrawer = useCallback(() => {
    const dialog = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!dialog?.open || !scroller) return;
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  }, []);

  // Sync mobile drawer state with IntersectionObserver & scroll fallback
  useEffect(() => {
    const dialog = drawerRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!dialog || !scroller || !sheet) return;

    const visibleThreshold = 1 / Math.max(1, window.innerWidth);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold) {
          if (dialog.open) {
            dialog.close();
          }
          setDrawerOpen(false);
        } else if (entry.intersectionRatio >= 0.98) {
          setDrawerOpen(true);
        }
      },
      { root: dialog, threshold: [visibleThreshold, 0.98] },
    );
    observer.observe(sheet);

    const supportsScrollTimeline =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('animation-timeline: scroll()');

    const handleScroll = () => {
      if (supportsScrollTimeline) return;
      const width = sheet.offsetWidth || 1;
      const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
      dialog.style.setProperty('--drawer-backdrop', String(ratio));
    };

    const handleCancel = (event: Event) => {
      if (event.cancelable) {
        event.preventDefault();
        closeDrawer();
      }
    };

    if (!supportsScrollTimeline) {
      scroller.addEventListener('scroll', handleScroll, { passive: true });
    }
    dialog.addEventListener('cancel', handleCancel);

    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', handleScroll);
      dialog.removeEventListener('cancel', handleCancel);
    };
  }, [closeDrawer]);

  const renderNavItem = (item: NavItem, inMobileDrawer: boolean) => {
    const current = isNavCurrent(item, pathname);
    return (
      <li key={item.id}>
        <Link
          href={item.href}
          onClick={inMobileDrawer ? closeDrawer : undefined}
          aria-current={current ? 'page' : undefined}
          className={`nb-sidebar-link ${current ? item.activeBg : 'bg-transparent'} ${
            item.secondary && !current ? 'text-[var(--ink-muted)] hover:text-[var(--ink)]' : ''
          }`}
        >
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-2 border-[#141414] ${
              current ? 'bg-[var(--surface)]' : 'bg-[var(--surface-muted)]'
            }`}
          >
            {renderNavIcon(item.id)}
          </span>

          <span className="font-display min-w-0 flex-1 truncate text-sm font-extrabold tracking-tight">
            {item.label}
          </span>

          {item.badge && (
            <span className="rounded-full border-[1.5px] border-[#141414] bg-[var(--solar)] px-2 py-0.5 font-mono text-[11px] font-extrabold leading-none text-[var(--ink)] tabular-nums">
              {item.badge}
            </span>
          )}

          {item.liveDot && !item.badge && (
            <span
              className="h-2 w-2 shrink-0 rounded-full border border-[#141414] bg-[#22c55e]"
              aria-hidden="true"
            />
          )}
        </Link>
      </li>
    );
  };

  const renderSidebarBody = (inMobileDrawer: boolean) => (
    <div className="flex h-full flex-col gap-5 p-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          href="/"
          onClick={inMobileDrawer ? closeDrawer : undefined}
          className="group flex min-w-0 items-center gap-2.5 no-underline"
        >
          <BrandDuoAvatar className="h-9 w-9 shrink-0 transition-transform group-hover:rotate-[-5deg]" />
          <div className="font-display flex items-center gap-1 text-lg font-extrabold tracking-tight text-[var(--ink)]">
            <span className="truncate">Doblo</span>
            <DaisyDoodle className="h-4 w-4 shrink-0" />
          </div>
        </Link>

        {inMobileDrawer && (
          <button
            type="button"
            autoFocus
            onClick={closeDrawer}
            aria-label="Close navigation sidebar"
            className="nb-icon-btn shrink-0 bg-[var(--surface-muted)] hover:bg-[var(--doom-soft)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav aria-label={inMobileDrawer ? 'Mobile navigation' : 'Primary'} className="flex flex-1 flex-col">
        <ul className="space-y-1.5">
          {primaryItems.map((item) => renderNavItem(item, inMobileDrawer))}
        </ul>

        <ul className="mt-auto space-y-1 border-t-2 border-[#141414]/12 pt-3">
          {secondaryItems.map((item) => renderNavItem(item, inMobileDrawer))}
        </ul>
      </nav>

      {inMobileDrawer && walletAddress && (
        <div className="nb-card-inset space-y-2 p-3">
          <div className="flex items-center justify-between text-xs font-extrabold">
            <span className="text-[var(--ink-muted)]">Doblo Balance</span>
            <span className="font-mono tabular-nums">
              {depositBalance !== null ? formatUsd(depositBalance) : '$—'}
            </span>
          </div>
        </div>
      )}
    </div>
  );

  if (isLanding) {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      {/* Persistent Left Sidebar (md+) */}
      <aside
        aria-label="Sidebar navigation"
        className="hidden md:sticky md:top-0 md:z-30 md:flex md:h-dvh md:w-[228px] md:shrink-0 md:flex-col md:overflow-y-auto md:border-r-[2.5px] md:border-[#141414] md:bg-[var(--surface)]/95 md:backdrop-blur-md lg:w-[244px]"
      >
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile Swipeable Sidebar Drawer (< md) */}
      <dialog
        ref={drawerRef}
        id={drawerId}
        aria-label="Navigation sidebar"
        className="nb-drawer md:hidden"
        onClick={(e) => {
          if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
            closeDrawer();
          }
        }}
      >
        <div ref={scrollerRef} className="nb-drawer-scroller">
          <div ref={sheetRef} className="nb-drawer-sheet">
            {renderSidebarBody(true)}
          </div>
        </div>
      </dialog>

      {/* Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-20 border-b-[2.5px] border-[#141414] bg-[var(--bg-canvas)]/92 backdrop-blur-md">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-2 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <button
                ref={openBtnRef}
                type="button"
                onClick={() => void openDrawer()}
                aria-label="Open navigation menu"
                aria-expanded={drawerOpen}
                aria-controls={drawerId}
                className="nb-icon-btn bg-[var(--surface)] hover:bg-[var(--solar)] md:hidden"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>

              <Link
                href="/"
                className="group flex min-w-0 items-center gap-2 no-underline md:hidden"
              >
                <BrandDuoAvatar className="h-8 w-8 shrink-0" />
                <span className="font-display truncate text-base font-extrabold tracking-tight text-[var(--ink)]">
                  Doblo
                </span>
              </Link>

              <span className="hidden items-center gap-1.5 text-xs font-bold text-[var(--ink-muted)] md:inline-flex">
                <span
                  className={`h-2 w-2 rounded-full border border-[#141414] ${
                    health?.ok ? 'bg-[#22c55e]' : 'bg-[var(--solar)]'
                  }`}
                  aria-hidden="true"
                />
                <span>Devnet</span>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {walletAddress && (
                <button
                  type="button"
                  onClick={() => setWalletDialogOpen(true)}
                  className="hidden cursor-pointer rounded-full border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-1 font-mono text-xs font-extrabold tabular-nums hover:bg-[var(--bloom-soft)] sm:inline-flex"
                  title="Doblo balance (click to deposit or withdraw)"
                >
                  {depositBalance !== null ? formatUsd(depositBalance) : '$—'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setWalletDialogOpen(true)}
                className={`nb-pill-chip min-h-[36px] px-3 text-xs font-extrabold ${
                  walletAddress && walletDevnetStatus.needsDevnetSetup
                    ? 'bg-[var(--doom-soft)] text-[#7f1d1d] hover:bg-[var(--doom)]'
                    : 'bg-[var(--solar)] hover:bg-[var(--bloom)]'
                }`}
              >
                {walletAddress && walletDevnetStatus.needsDevnetSetup ? (
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {walletAddress
                    ? `${isDemoWallet ? 'Demo · ' : ''}${truncateAddress(walletAddress, 4, 4)}`
                    : 'Connect Wallet'}
                </span>
              </button>
            </div>
          </div>
        </header>

        {adminMode && health?.ok && (
          <div className="border-b-[2.5px] border-[#141414] bg-[var(--lilac-soft)]">
            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-1.5 sm:px-6">
              <span className="nb-badge bg-[var(--lilac)] text-[10px] uppercase">Inspector</span>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold">
                <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-0.5">
                  <span className="h-2 w-2 rounded-full bg-[#16a34a]" />
                  Solana Devnet{health.slot ? ` #${health.slot}` : ''}
                </span>
                {typeof health.activeDevnetMarketsCount === 'number' && (
                  <span className="inline-flex items-center rounded-full border-2 border-[#141414] bg-[var(--bloom-soft)] px-2.5 py-0.5">
                    {health.activeDevnetMarketsCount} pools
                  </span>
                )}
                {health.pmAmmProgramId && (
                  <a
                    href={solanaExplorerAddressUrl(health.pmAmmProgramId)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 rounded-full border-2 border-[#141414] bg-[var(--solar-soft)] px-2.5 py-0.5 no-underline hover:bg-[var(--solar)]"
                  >
                    Program {truncateAddress(health.pmAmmProgramId, 4, 4)}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {walletAddress && walletDevnetStatus.needsDevnetSetup && (
          <div className="mx-auto mt-3 w-full max-w-5xl px-4 sm:px-6">
            <div
              role="alert"
              className="nb-card-sm flex flex-wrap items-center justify-between gap-3 bg-[var(--doom-soft)] px-4 py-2.5 text-xs font-bold text-[#7f1d1d]"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{formatDevnetMismatchMessage(walletDevnetStatus)}</span>
              </span>
              <button
                type="button"
                onClick={() => setWalletDialogOpen(true)}
                className="nb-pill-chip bg-[var(--surface)] px-3 text-xs font-extrabold text-[var(--ink)] hover:bg-[var(--solar)]"
              >
                Wallet Settings
              </button>
            </div>
          </div>
        )}

        {fundingNotice && (
          <div className="mx-auto mt-3 w-full max-w-5xl px-4 sm:px-6">
            <div
              role="status"
              className={`nb-card-sm flex items-center justify-between gap-3 px-4 py-2.5 text-xs font-bold ${
                fundingNotice.isError
                  ? 'bg-[var(--doom-soft)] text-[#7f1d1d]'
                  : 'bg-[var(--bloom-soft)] text-[#14532d]'
              }`}
            >
              <span className="flex flex-wrap items-center gap-2">
                <span>{fundingNotice.text}</span>
                {fundingNotice.txSig && (
                  <a
                    href={solanaExplorerTxUrl(fundingNotice.txSig)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 underline"
                  >
                    Tx
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </span>
              <button
                type="button"
                onClick={clearFundingNotice}
                aria-label="Dismiss funding notice"
                className="rounded-full p-1 hover:bg-black/10"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {snapshotError && (
          <div className="mx-auto mt-4 w-full max-w-5xl px-4 sm:px-6">
            <div
              role="alert"
              className="nb-card-sm bg-[var(--doom-soft)] px-4 py-2.5 text-sm font-bold text-[#7f1d1d]"
            >
              {snapshotError}
            </div>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 sm:px-6 md:py-6"
        >
          {children}
        </main>

        <footer className="border-t-2 border-[#141414]/12 px-4 py-3 text-xs font-semibold text-[var(--ink-muted)] sm:px-6">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
            <span>Doblo</span>
            <button
              type="button"
              role="switch"
              aria-checked={adminMode}
              onClick={toggleAdminMode}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
            >
              <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
              <span>Inspector: {adminMode ? 'On' : 'Off'}</span>
            </button>
          </div>
        </footer>
      </div>

      <WalletModal />
    </div>
  );
}
