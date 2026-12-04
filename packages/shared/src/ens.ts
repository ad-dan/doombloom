import type { Address } from 'viem';
import rawAddresses from '../addresses.json' with { type: 'json' };

export const SEPOLIA_CHAIN_ID = 11155111 as const;

export const AGENT_ROLES = ['scout', 'critic', 'trader', 'warden'] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const AGENT_ENS_LABELS = {
  scout: 'bloomer',
  critic: 'doomer',
  trader: 'zoomer',
  warden: 'boomer',
} as const satisfies Record<AgentRole, string>;

export type AgentEnsLabel = (typeof AGENT_ENS_LABELS)[AgentRole];

export const AGENT_DISPLAY_NAMES: Record<AgentRole, string> = {
  scout: 'Bloomer',
  critic: 'Doomer',
  trader: 'Zoomer',
  warden: 'Boomer',
};

export const SEPOLIA_ADDRESSES = rawAddresses as {
  chainId: number;
  network: string;
  contracts: {
    depositGateway: Address;
    marketSim: Address;
    bloxchainAccount: Address | null;
  };
  tokens: {
    weth: Address;
    usdc: Address;
  };
  extraTokens?: Array<{
    symbol: string;
    name: string;
    address: Address;
    decimals: number;
    supportsPermit?: boolean;
    swapToUsdc: boolean;
  }>;
  uniswap: {
    universalRouter: Address;
    permit2DisabledProxy: Address;
  };
  ensv2: {
    domain: string;
    rootRegistry: Address;
    ethRegistry: Address;
    ethRegistrar: Address;
    userRegistryImpl: Address;
    verifiableFactory: Address;
    universalResolver: Address;
    universalResolverV2: Address;
    subregistry: Address | null;
  };
  erc8004: {
    identityRegistry: Address;
    reputationRegistry: Address;
    validationRegistry: Address;
    agentIds: Record<AgentRole, string | null>;
  };
  actors: {
    deployer: Address;
    trader: Address;
    warden: Address;
    backup: Address;
  };
  deployTxs: Record<string, `0x${string}`>;
};

export function agentEnsLabel(role: AgentRole): AgentEnsLabel {
  return AGENT_ENS_LABELS[role];
}

export function agentSubname(role: AgentRole, domain = SEPOLIA_ADDRESSES.ensv2.domain): string {
  return `${AGENT_ENS_LABELS[role]}.${domain}`;
}

export function ensip25Key(agentId: string | number | bigint): string {
  return `agent-registration[${SEPOLIA_ADDRESSES.erc8004.identityRegistry}][${agentId.toString()}]`;
}

export const ENSIP26_KEYS = {
  a2a: 'agent-endpoint[a2a]',
  mcp: 'agent-endpoint[mcp]',
  x402: 'agent-endpoint[x402]',
  context: 'agent-context',
} as const;
