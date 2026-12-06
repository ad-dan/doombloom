import type { Metadata } from 'next';
import { WalletView } from '@/components/WalletView';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Wallet',
  description:
    'Deposit ETH, WETH, or USDC via Uniswap, configure per-bet limits, and withdraw Sepolia USDC anytime.',
  path: '/wallet',
});

export default function WalletPage() {
  return <WalletView />;
}
