'use client';

import { SEPOLIA_ADDRESSES } from '@doomorbloom/shared';
import {
  ArrowUpRight,
  Bot,
  Briefcase,
  CheckCircle2,
  Compass,
  Globe,
  Loader2,
  LogOut,
  Shield,
  SlidersHorizontal,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import { formatEther } from 'viem';
import {
  useBalance,
  useChainId,
  useConnect,
  useConnection,
  useDisconnect,
  useSwitchChain,
} from 'wagmi';
import { sepolia } from 'wagmi/chains';
import { useAppState } from '@/components/AppContext';
import { BrandDuoAvatar, DaisyDoodle } from '@/components/Mascots';
import { etherscanAddressUrl, formatUsd, truncateHex } from '@/lib/format';
import { isActiveConvictionLifecycle, summarizeConviction } from '@/lib/positions';

interface NavItem {
  href: string;
  label: string;
  badge?: string;
  mobileOnlyBadge?: boolean;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  const {
    adminMode,
    toggleAdminMode,
    theses,
    positions,
    health,
    snapshotError,
    walletSummary,
    siweToken,
    isSigningIn,
    signOutSiwe,
  } = useAppState();

  const { address, isConnected } = useConnection();
  const chainId = useChainId();
  const { connectors, mutateAsync: connectAsync, isPending: isConnecting } = useConnect();
  const { mutateAsync: disconnectAsync } = useDisconnect();
  const { mutateAsync: switchChainAsync } = useSwitchChain();

  const { data: walletEthBal } = useBalance({
    address,
    chainId: sepolia.id,
    query: { enabled: Boolean(address) },
  });

  const openPositionsCount = useMemo(() => {
    if (!isConnected || !address) return 0;
    const normalized = address.toLowerCase();
    return theses
      .filter((t) => t.user_address.toLowerCase() === normalized)
      .filter((t) => isActiveConvictionLifecycle(summarizeConviction(t, positions).lifecycle))
      .length;
  }, [address, isConnected, positions, theses]);

  const userNav: NavItem[] = [
    { href: '/', label: 'Invest' },
    {
      href: '/positions',
      label: 'Positions',
      badge: openPositionsCount > 0 ? String(openPositionsCount) : undefined,
    },
    {
      href: '/wallet',
      label: 'Wallet',
      badge: isConnected && walletSummary ? formatUsd(walletSummary.availableUsd) : undefined,
      mobileOnlyBadge: true,
    },
  ];

  const adminNav: NavItem[] = [
    { href: '/agents', label: 'Agent Brain' },
    { href: '/guardrails', label: 'Guardrails' },
    { href: '/explorer', label: 'ENSv2 & x402' },
  ];

  const handleConnect = async () => {
    const injectedConnector = connectors[0];
    if (!injectedConnector) return;
    await connectAsync({ connector: injectedConnector, chainId: sepolia.id });
  };

  const handleDisconnect = async () => {
    signOutSiwe();
    await disconnectAsync();
  };

  const renderNavIcon = (href: string) => {
    switch (href) {
      case '/':
        return <Compass className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/positions':
        return <Briefcase className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/wallet':
        return <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/agents':
        return <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      case '/guardrails':
        return <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
      default:
        return <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      {/* Compact Single-Row Top Header (avoid backdrop-filter on <md so fixed mobile bottom dock anchors to viewport) */}
      <header className="sticky top-0 z-30 border-b-[2.5px] border-[#141414] bg-[var(--bg-canvas)] md:bg-[var(--bg-canvas)]/90 md:backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2.5 px-4 py-2.5 sm:gap-3 sm:px-6">
          {/* Brand */}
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

          {/* Primary Navigation (inline dark pill rail on desktop, floating bottom dock on mobile) */}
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
                        <span
                          className={`rounded-full border-[1.5px] border-[#141414] px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums ${
                            item.mobileOnlyBadge ? 'sm:hidden ' : ''
                          }${
                            item.href === '/wallet'
                              ? 'bg-[var(--bloom)] text-[var(--ink)]'
                              : 'bg-[var(--solar)] text-[var(--ink)]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Right Wallet & Mode Controls */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {!isConnected ? (
              <button
                type="button"
                onClick={handleConnect}
                disabled={isConnecting}
                className="nb-btn bg-[var(--solar)] px-3.5 text-xs sm:text-sm"
              >
                <Wallet className="h-4 w-4" aria-hidden="true" />
                <span>{isConnecting ? 'Connecting…' : 'Connect'}</span>
              </button>
            ) : chainId !== sepolia.id ? (
              <button
                type="button"
                onClick={() => switchChainAsync({ chainId: sepolia.id })}
                className="nb-btn bg-[var(--doom)] px-3.5 text-xs sm:text-sm"
              >
                Switch Sepolia
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <Link
                  href="/wallet"
                  title="Open Vault & Deposit"
                  className={`hidden items-center gap-1.5 rounded-full border-2 border-[#141414] px-3 py-1.5 text-xs font-extrabold tabular-nums no-underline shadow-[2px_2px_0_#141414] transition-transform hover:-translate-y-0.5 sm:inline-flex ${
                    (walletSummary?.availableUsd ?? 0) > 0
                      ? 'bg-[var(--bloom)]'
                      : 'bg-[var(--solar)]'
                  }`}
                >
                  <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{walletSummary ? formatUsd(walletSummary.availableUsd) : '$0.00'}</span>
                </Link>

                {siweToken ? (
                  <span
                    title="Signed in for 0-popup betting"
                    className="hidden items-center gap-1.5 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-bold shadow-[2px_2px_0_#141414] md:inline-flex"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#15803d]" aria-hidden="true" />
                    <span className="font-mono">{truncateHex(address, 5, 4)}</span>
                    {walletEthBal && (
                      <span className="border-s border-[#141414]/20 ps-1.5 font-mono text-[10px] text-[var(--ink-muted)]">
                        {Number(formatEther(walletEthBal.value)).toFixed(2)} ETH
                      </span>
                    )}
                  </span>
                ) : isSigningIn ? (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#141414] bg-[var(--sky)] px-2.5 py-1.5 text-[11px] font-bold"
                  >
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    <span className="hidden sm:inline">Signing in…</span>
                  </span>
                ) : (
                  <span className="hidden rounded-full border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-[11px] font-bold md:inline-flex">
                    {truncateHex(address, 5, 4)}
                  </span>
                )}

                <button
                  type="button"
                  onClick={handleDisconnect}
                  aria-label="Disconnect wallet"
                  title="Disconnect wallet"
                  className="nb-icon-btn bg-[var(--surface)] hover:bg-[var(--doom-soft)]"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}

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

      {/* Optional Non-Sticky Admin Strip (only when Admin Mode enabled) */}
      {adminMode && (
        <div className="border-b-[2.5px] border-[#141414] bg-[var(--lilac-soft)]">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
            <nav aria-label="Admin" className="flex flex-wrap items-center gap-1.5">
              <span className="nb-badge bg-[var(--lilac)] text-[10px] uppercase">
                Inspector
              </span>
              {adminNav.map((item) => {
                const current = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={current ? 'page' : undefined}
                    className={`nb-pill-chip min-h-[32px] px-3 text-xs no-underline ${
                      current
                        ? 'bg-[var(--solar)] shadow-[2px_2px_0_#141414]'
                        : 'bg-[var(--surface)] hover:bg-[var(--peach-soft)]'
                    }`}
                  >
                    {renderNavIcon(item.href)}
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            {health?.ok && (
              <div className="flex items-center gap-2 font-mono text-[11px] font-bold">
                <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#141414] bg-[var(--surface)] px-2.5 py-0.5">
                  <span className="nb-pulse-ring inline-block h-2 w-2 rounded-full bg-[#16a34a]" />
                  Sepolia #{health.blockNumber}
                </span>
                {health.bloxchainAccount && (
                  <a
                    href={etherscanAddressUrl(health.bloxchainAccount)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 rounded-full border-2 border-[#141414] bg-[var(--solar-soft)] px-2.5 py-0.5 no-underline hover:bg-[var(--solar)]"
                  >
                    Vault {truncateHex(health.bloxchainAccount, 6, 4)}
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sync Warning if Supabase fails */}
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

      {/* Main Content */}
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
              ENSv2: {SEPOLIA_ADDRESSES.ensv2.domain} · Bloxchain + Uniswap + Polymarket
            </span>
          )}
        </div>
      </footer>
    </div>
  );
}
