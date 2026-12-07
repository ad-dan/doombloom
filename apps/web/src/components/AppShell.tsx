'use client';

import {
  ArrowUpRight,
  Bot,
  Briefcase,
  Coins,
  Compass,
  Loader2,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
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

interface NavItem {
  href: string;
  label: string;
  badge?: string;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  const {
    adminMode,
    toggleAdminMode,
    walletAddress,
    setWalletDialogOpen,
    usdcBalance,
    isMintingFaucet,
    faucetNotice,
    clearFaucetNotice,
    mintTestUsdc,
    theses,
    positions,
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

  const userNav: NavItem[] = [
    { href: '/', label: 'Feed' },
    {
      href: '/positions',
      label: 'Portfolio',
      badge: openPositionsCount > 0 ? String(openPositionsCount) : undefined,
    },
    { href: '/agents', label: 'Agents' },
  ];

  const renderNavIcon = (href: string) => {
    switch (href) {
      case '/':
        return <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/positions':
        return <Briefcase className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/agents':
      default:
        return <Bot className="h-4 w-4 shrink-0" aria-hidden="true" />;
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b-[2.5px] border-[#141414] bg-[var(--bg-canvas)] md:bg-[var(--bg-canvas)]/90 md:backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2.5 px-4 py-2.5 sm:gap-3 sm:px-6">
          <Link
            href="/"
            className="group flex shrink-0 items-center gap-2 no-underline sm:gap-2.5"
          >
            <BrandDuoAvatar className="h-8 w-8 shrink-0 transition-transform group-hover:rotate-[-5deg] sm:h-9 sm:w-9" />
            <span className="font-display flex items-center gap-1 text-base font-extrabold tracking-tight text-[var(--ink)] sm:text-xl">
              <span>DoomOrBloom</span>
              <DaisyDoodle className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
            </span>
          </Link>

          <nav
            aria-label="Primary"
            className="fixed inset-x-4 bottom-3 z-40 flex justify-center md:static md:inset-auto"
          >
            <ul className="flex w-full max-w-sm items-center justify-between gap-1 rounded-full border-[2.5px] border-[#141414] bg-[var(--nav-dark)] p-1 shadow-[4px_4px_0_#141414] md:w-auto md:max-w-none md:justify-start md:shadow-[3px_3px_0_#141414]">
              {userNav.map((item) => {
                const current = pathname === item.href;
                return (
                  <li key={item.href} className="flex-1 md:flex-initial">
                    <Link
                      href={item.href}
                      aria-current={current ? 'page' : undefined}
                      className={`nb-nav-pill flex min-h-[40px] items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold no-underline transition-colors sm:px-4 sm:text-sm ${
                        current
                          ? 'border-2 border-[#141414] bg-[var(--surface)] text-[var(--ink)]'
                          : 'border-2 border-transparent text-[#FAF2E4] hover:bg-white/12'
                      }`}
                    >
                      {renderNavIcon(item.href)}
                      <span>{item.label}</span>
                      {item.badge && (
                        <span className="rounded-full border-[1.5px] border-[#141414] bg-[var(--solar)] px-1.5 py-0.5 text-[10px] font-extrabold leading-none text-[var(--ink)] tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {walletAddress && (
              <>
                <button
                  type="button"
                  onClick={() => void mintTestUsdc()}
                  disabled={isMintingFaucet}
                  title="Mint 1,000 Devnet Test USDC"
                  className="nb-pill-chip hidden min-h-[38px] bg-[var(--bloom)] px-3 text-xs font-extrabold hover:bg-[var(--solar)] disabled:opacity-60 sm:inline-flex"
                >
                  {isMintingFaucet ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isMintingFaucet ? 'Minting…' : '+1k mUSDC'}</span>
                </button>

                <span
                  className="nb-badge hidden bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs font-extrabold tabular-nums md:inline-flex"
                  title="Devnet Test USDC balance"
                >
                  {usdcBalance !== null ? formatUsd(usdcBalance) : '$—'}
                </span>
              </>
            )}

            <button
              type="button"
              onClick={() => setWalletDialogOpen(true)}
              className={`nb-pill-chip min-h-[38px] px-3 text-xs font-extrabold ${
                walletAddress
                  ? 'bg-[var(--solar)] hover:bg-[var(--solar-soft)]'
                  : 'bg-[var(--solar)] hover:bg-[var(--bloom)]'
              }`}
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {walletAddress ? truncateAddress(walletAddress, 4, 4) : 'Connect Wallet'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={adminMode}
              aria-label="Toggle Admin Mode"
              title={adminMode ? 'Inspector Mode On' : 'Inspector Mode Off'}
              onClick={toggleAdminMode}
              className={`nb-icon-btn gap-1.5 px-2.5 sm:px-3 ${
                adminMode
                  ? 'bg-[var(--lilac)]'
                  : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden text-xs font-extrabold lg:inline">
                {adminMode ? 'Dev On' : 'Dev'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {adminMode && health?.ok && (
        <div className="border-b-[2.5px] border-[#141414] bg-[var(--lilac-soft)]">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
            <span className="nb-badge bg-[var(--lilac)] text-[10px] uppercase">
              Inspector
            </span>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold">
              <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-0.5">
                <span className="nb-pulse-ring inline-block h-2 w-2 rounded-full bg-[#16a34a]" />
                Solana Devnet{health.slot ? ` #${health.slot}` : ''}
              </span>
              {typeof health.activeDevnetMarketsCount === 'number' && (
                <span className="inline-flex items-center rounded-full border-2 border-[#141414] bg-[var(--bloom-soft)] px-2.5 py-0.5">
                  {health.activeDevnetMarketsCount} Live Pools
                </span>
              )}
              {health.pmAmmProgramId && (
                <a
                  href={solanaExplorerAddressUrl(health.pmAmmProgramId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 rounded-full border-2 border-[#141414] bg-[var(--solar-soft)] px-2.5 py-0.5 no-underline hover:bg-[var(--solar)]"
                >
                  pm-AMM {truncateAddress(health.pmAmmProgramId, 4, 4)}
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {faucetNotice && (
        <div className="mx-auto mt-3 w-full max-w-5xl px-4 sm:px-6">
          <div
            role="status"
            className={`nb-card-sm flex items-center justify-between gap-3 px-4 py-2.5 text-xs font-bold ${
              faucetNotice.isError
                ? 'bg-[var(--doom-soft)] text-[#7f1d1d]'
                : 'bg-[var(--bloom-soft)] text-[#14532d]'
            }`}
          >
            <span className="flex flex-wrap items-center gap-2">
              <span>{faucetNotice.text}</span>
              {faucetNotice.txSig && (
                <a
                  href={solanaExplorerTxUrl(faucetNotice.txSig)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 underline"
                >
                  Explorer Tx
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </span>
            <button
              type="button"
              onClick={clearFaucetNotice}
              aria-label="Dismiss faucet notice"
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
            Sync warning: {snapshotError}
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 px-4 pt-5 pb-24 sm:px-6 md:py-7"
      >
        {children}
      </main>

      <footer className="border-t-2 border-[#141414]/15 bg-[var(--bg-canvas)]/70 px-4 py-3.5 pb-24 text-xs font-semibold text-[var(--ink-muted)] sm:px-6 md:pb-4">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <span>DoomOrBloom · Conviction Markets</span>
            {health?.ok && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#141414]/30 bg-[var(--bloom-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--ink)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#16a34a]" />
                Fleet Online
              </span>
            )}
          </span>
          {adminMode && (
            <span className="font-mono text-[11px]">
              Solana Devnet · Paradigm pm-AMM
            </span>
          )}
        </div>
      </footer>

      <WalletModal />
    </div>
  );
}
