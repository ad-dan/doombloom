'use client';

import { SEPOLIA_ADDRESSES } from '@doomorbloom/shared';
import {
  ArrowUpRight,
  Bot,
  Briefcase,
  CheckCircle2,
  Compass,
  Globe,
  LogOut,
  Menu,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import { etherscanAddressUrl, formatUsd, truncateHex } from '@/lib/format';
import { isActiveConvictionLifecycle, summarizeConviction } from '@/lib/positions';

interface NavItem {
  href: string;
  label: string;
  description: string;
  badge?: string;
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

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
    ensureSiweSession,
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
    {
      href: '/',
      label: 'Invest',
      description: 'Back a topic in $',
    },
    {
      href: '/positions',
      label: 'Positions',
      description: 'Your topics & P&L',
      badge: openPositionsCount > 0 ? String(openPositionsCount) : undefined,
    },
    {
      href: '/wallet',
      label: 'Wallet',
      description: 'Deposit, limits & withdraw',
      badge: isConnected && walletSummary ? formatUsd(walletSummary.availableUsd) : undefined,
    },
  ];

  const adminNav: NavItem[] = [
    {
      href: '/agents',
      label: 'Agent Brain',
      description: 'Live 4-agent logs',
    },
    {
      href: '/guardrails',
      label: 'Guardrails',
      description: 'Bloxchain security',
    },
    {
      href: '/explorer',
      label: 'ENSv2 & x402',
      description: 'Identity & paywall',
    },
  ];

  const openDrawer = () => {
    const dialog = drawerRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
      setDrawerOpen(true);
    }
  };

  const closeDrawer = () => {
    const dialog = drawerRef.current;
    if (dialog?.open) {
      dialog.close();
    }
    setDrawerOpen(false);
  };

  useEffect(() => {
    closeDrawer();
  }, [pathname]);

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
      case '/wallet':
        return <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/positions':
        return <Briefcase className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/agents':
        return <Bot className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case '/guardrails':
        return <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />;
      default:
        return <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />;
    }
  };

  const renderSidebarInner = (isMobileDrawer = false) => (
    <div className="flex h-full flex-col justify-between gap-6 p-4">
      <div className="space-y-6">
        {/* Brand */}
        <div className="flex items-start justify-between gap-2 border-b-3 border-[#111111] pb-4">
          <Link href="/" className="group block no-underline">
            <div className="flex items-center gap-1.5">
              <span className="nb-badge bg-[var(--doom)]">DOOM</span>
              <span className="font-mono text-[11px] font-bold">OR</span>
              <span className="nb-badge bg-[var(--bloom)]">BLOOM</span>
            </div>
            <p className="mt-2 text-xs font-bold uppercase tracking-wide text-[var(--ink-muted)]">
              Conviction Markets
            </p>
          </Link>

          {isMobileDrawer && (
            <button
              type="button"
              onClick={closeDrawer}
              aria-label="Close navigation menu"
              className="flex h-10 w-10 cursor-pointer items-center justify-center border-2 border-[#111111] bg-white shadow-[2px_2px_0_#111111]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Consumer Routes */}
        <nav aria-label={isMobileDrawer ? 'Mobile navigation' : 'Primary navigation'}>
          <div className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
            App
          </div>
          <ul className="space-y-2">
            {userNav.map((item) => {
              const current = pathname === item.href;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={current ? 'page' : undefined}
                    className={`nb-nav-link flex items-center justify-between gap-3 border-3 border-[#111111] px-3.5 py-2.5 transition-transform ${
                      current
                        ? 'bg-[var(--solar)] shadow-[4px_4px_0_#111111]'
                        : 'bg-white hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[var(--surface-muted)] hover:shadow-[3px_3px_0_#111111]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {renderNavIcon(item.href)}
                      <div>
                        <div className="text-sm font-bold leading-tight">{item.label}</div>
                        <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                          {item.description}
                        </div>
                      </div>
                    </div>
                    {item.badge && (
                      <span className="nb-badge bg-white font-mono">{item.badge}</span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>

          {/* Admin / Hackathon Routes */}
          {adminMode && (
            <div className="mt-6 border-t-2 border-dashed border-[#111111] pt-4">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                  Admin &amp; Protocol
                </span>
                <span className="border border-[#111111] bg-[var(--solar)] px-1.5 py-0.5 font-mono text-[10px] font-bold">
                  DEMO
                </span>
              </div>
              <ul className="space-y-2">
                {adminNav.map((item) => {
                  const current = pathname === item.href;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={current ? 'page' : undefined}
                        className={`nb-nav-link flex items-center gap-2.5 border-3 border-[#111111] px-3.5 py-2.5 transition-transform ${
                          current
                            ? 'bg-[var(--sky)] shadow-[4px_4px_0_#111111]'
                            : 'bg-white hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[var(--surface-muted)] hover:shadow-[3px_3px_0_#111111]'
                        }`}
                      >
                        {renderNavIcon(item.href)}
                        <div>
                          <div className="text-sm font-bold leading-tight">{item.label}</div>
                          <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                            {item.description}
                          </div>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </nav>
      </div>

      {/* Sidebar Bottom: Admin Mode Toggle */}
      <div className="space-y-3 border-t-3 border-[#111111] pt-4">
        <div
          className={`border-3 border-[#111111] p-3 shadow-[3px_3px_0_#111111] ${
            adminMode ? 'bg-[var(--solar)]' : 'bg-[var(--surface-muted)]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <div className="text-xs font-bold uppercase tracking-wide">Admin Mode</div>
                <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                  {adminMode ? 'Hackathon tools active' : 'Consumer mode'}
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={adminMode}
              aria-label="Toggle Admin Mode"
              onClick={toggleAdminMode}
              className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer items-center border-2 border-[#111111] transition-colors ${
                adminMode ? 'bg-[#111111]' : 'bg-white'
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 border-2 border-[#111111] transition-transform ${
                  adminMode
                    ? 'translate-x-6 bg-[var(--bloom)]'
                    : 'translate-x-1 bg-[var(--surface-muted)]'
                }`}
              />
            </button>
          </div>
        </div>

        {adminMode && health?.ok && (
          <div className="border-2 border-[#111111] bg-white px-3 py-2 font-mono text-[11px]">
            <div className="font-bold">Sepolia Block #{health.blockNumber}</div>
            {health.bloxchainAccount && (
              <a
                href={etherscanAddressUrl(health.bloxchainAccount)}
                target="_blank"
                rel="noreferrer"
                className="mt-0.5 inline-flex items-center gap-1 underline"
              >
                Vault {truncateHex(health.bloxchainAccount, 6, 4)}
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:flex">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden w-72 shrink-0 border-r-3 border-[#111111] bg-white lg:sticky lg:top-0 lg:block lg:h-screen lg:overflow-y-auto">
        {renderSidebarInner(false)}
      </aside>

      {/* Mobile Navigation Drawer (<dialog>) */}
      <dialog
        ref={drawerRef}
        aria-label="Navigation menu"
        onCancel={() => setDrawerOpen(false)}
        onClick={(e) => {
          if (e.target === drawerRef.current) closeDrawer();
        }}
        className="m-0 h-full max-h-none w-[min(20rem,86vw)] max-w-none border-r-3 border-[#111111] bg-white p-0 backdrop:bg-black/45"
      >
        {renderSidebarInner(true)}
      </dialog>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Top Header Bar */}
        <header className="sticky top-0 z-20 border-b-3 border-[#111111] bg-[var(--bg-canvas)]/95 px-4 py-3 backdrop-blur-xs sm:px-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={openDrawer}
                aria-label="Open navigation menu"
                aria-expanded={drawerOpen}
                className="flex h-11 w-11 cursor-pointer items-center justify-center border-3 border-[#111111] bg-white shadow-[3px_3px_0_#111111] lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>

              <Link href="/" className="font-bold tracking-tight no-underline lg:hidden">
                DoomOrBloom
              </Link>

              <span className="nb-badge bg-white">
                <span className="h-2 w-2 rounded-full bg-[#16a34a]" aria-hidden="true" />
                Sepolia Testnet
              </span>

              {adminMode && (
                <span className="nb-badge bg-[var(--solar)]">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  Admin Mode
                </span>
              )}
            </div>

            {/* Wallet Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {!isConnected ? (
                <button
                  type="button"
                  onClick={handleConnect}
                  disabled={isConnecting}
                  className="nb-btn bg-[var(--solar)] text-sm"
                >
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  {isConnecting ? 'Connecting…' : 'Connect Wallet'}
                </button>
              ) : chainId !== sepolia.id ? (
                <button
                  type="button"
                  onClick={() => switchChainAsync({ chainId: sepolia.id })}
                  className="nb-btn bg-[var(--doom)] text-sm"
                >
                  Switch to Sepolia
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/wallet"
                    className={`nb-card-sm flex items-center gap-1.5 px-3 py-2 font-mono text-xs font-bold no-underline transition-transform hover:-translate-y-0.5 ${
                      (walletSummary?.availableUsd ?? 0) > 0
                        ? 'bg-[var(--bloom-soft)]'
                        : 'bg-[var(--solar)]'
                    }`}
                  >
                    <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {walletSummary ? formatUsd(walletSummary.availableUsd) : '$0.00'}
                    </span>
                  </Link>

                  {!siweToken ? (
                    <button
                      type="button"
                      onClick={() => void ensureSiweSession().catch(() => undefined)}
                      disabled={isSigningIn}
                      className="flex h-10 cursor-pointer items-center gap-1.5 border-3 border-[#111111] bg-[var(--sky)] px-2.5 text-xs font-bold shadow-[3px_3px_0_#111111] hover:bg-[var(--solar)]"
                    >
                      {isSigningIn ? 'Signing in…' : 'Sign In (1-Click)'}
                    </button>
                  ) : (
                    <span
                      title="Signed in for 0-popup betting"
                      className="hidden items-center gap-1 border-2 border-[#111111] bg-white px-2 py-1 font-mono text-[11px] font-bold sm:inline-flex"
                    >
                      <CheckCircle2 className="h-3 w-3 text-[#16a34a]" aria-hidden="true" />
                      Active
                    </span>
                  )}

                  <div className="nb-card-sm flex items-center gap-2 bg-white px-3 py-2 font-mono text-xs font-bold">
                    <span>{truncateHex(address, 6, 4)}</span>
                    {walletEthBal && (
                      <span className="hidden border-l-2 border-[#111111] pl-2 md:inline">
                        {Number(formatEther(walletEthBal.value)).toFixed(3)} ETH
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleDisconnect}
                    aria-label="Disconnect wallet"
                    className="flex h-10 cursor-pointer items-center gap-1.5 border-3 border-[#111111] bg-white px-2.5 text-xs font-bold shadow-[3px_3px_0_#111111] hover:bg-[var(--surface-muted)]"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Disconnect</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Sync Warning if Supabase fails */}
        {snapshotError && (
          <div className="mx-auto mt-4 w-full max-w-6xl px-4 sm:px-6">
            <div
              role="alert"
              className="border-3 border-[#111111] bg-[var(--doom-soft)] px-4 py-2.5 text-sm font-bold text-[#7f1d1d]"
            >
              Sync warning: {snapshotError}
            </div>
          </div>
        )}

        {/* Main Page Outlet */}
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:py-8"
        >
          {children}
        </main>

        <footer className="border-t-2 border-[#111111]/20 px-4 py-4 text-xs font-medium text-[var(--ink-muted)] sm:px-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
            <span>DoomOrBloom · Conviction Markets on Ethereum Sepolia</span>
            {adminMode && (
              <span className="font-mono">
                ENSv2: {SEPOLIA_ADDRESSES.ensv2.domain} · Bloxchain + Uniswap + Polymarket Gamma
              </span>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
