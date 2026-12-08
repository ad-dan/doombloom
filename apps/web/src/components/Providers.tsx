'use client';

import { createHttpOnlySolanaConnection } from '@doomorbloom/shared';
import { ConnectionContext, WalletProvider } from '@solana/wallet-adapter-react';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom';
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { AppStateProvider } from '@/components/AppContext';
import { DemoWalletAdapter } from '@/lib/demo-wallet';
import { getSolanaRpcUrl } from '@/lib/solana';

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const endpoint = useMemo(() => getSolanaRpcUrl(), []);
  const connection = useMemo(
    () => createHttpOnlySolanaConnection(endpoint, 'confirmed'),
    [endpoint],
  );
  const wallets = useMemo(
    () => [new DemoWalletAdapter(), new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    [],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ConnectionContext.Provider value={{ connection }}>
        <WalletProvider wallets={wallets} autoConnect>
          <AppStateProvider>{children}</AppStateProvider>
        </WalletProvider>
      </ConnectionContext.Provider>
    </QueryClientProvider>
  );
}
