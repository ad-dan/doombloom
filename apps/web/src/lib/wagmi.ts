import { addEnsContracts } from '@ensdomains/ensjs';
import { createPublicClient, http } from 'viem';
import { createConfig, injected } from 'wagmi';
import { sepolia } from 'wagmi/chains';

export const sepoliaWithEns = addEnsContracts(sepolia);

export function getRpcProxyUrl(): string {
  if (typeof window !== 'undefined') {
    return `${window.location.origin}/api/rpc`;
  }
  return process.env.SEPOLIA_RPC_URL?.trim() || 'http://127.0.0.1:3000/api/rpc';
}

export const wagmiConfig = createConfig({
  chains: [sepolia],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http('/api/rpc'),
  },
  ssr: true,
});

export function createBrowserEnsClient() {
  return createPublicClient({
    chain: sepoliaWithEns,
    transport: http(getRpcProxyUrl()),
  });
}
