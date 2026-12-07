import rawAddresses from '../addresses.json' with { type: 'json' };

export const SOLANA_CLUSTER = 'devnet' as const;
export const SOLANA_DEFAULT_DEVNET_RPC = 'https://api.devnet.solana.com';

export const PREDICT_PM_AMM_PROGRAM_ID = 'GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y';
export const PREDICT_DEVNET_USDC_MINT = '3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ';
export const PREDICT_PROTOCOL_DAO = '4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph';
export const PREDICT_DEVNET_FAUCET_URL = 'https://pm-amm-devnet.vercel.app/api/faucet';
export const PREDICT_MARKET_ACCOUNT_SIZE = 443;
export const PREDICT_SWAP_FEE_BPS = 200; // 2% on USDC leg; YES<->NO is free

export const AGENT_ROLES = ['scout', 'critic', 'trader', 'warden'] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const AGENT_DISPLAY_NAMES: Record<AgentRole, string> = {
  scout: 'Bloomer',
  critic: 'Doomer',
  trader: 'Zoomer',
  warden: 'Boomer',
};

export interface SolanaDevnetAddresses {
  cluster: string;
  rpcUrl: string;
  programs: {
    pmAmm: string;
  };
  mints: {
    usdc: string;
  };
  actors: {
    protocolDao: string;
    warden: string;
  };
  endpoints: {
    faucet: string;
    referenceApp: string;
  };
}

export const SOLANA_ADDRESSES = rawAddresses as SolanaDevnetAddresses;

export function getPmAmmProgramId(): string {
  return (
    process.env.PM_AMM_PROGRAM_ID?.trim() ||
    process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID?.trim() ||
    SOLANA_ADDRESSES.programs.pmAmm
  );
}

export function getTestUsdcMint(): string {
  return (
    process.env.USDC_MINT?.trim() ||
    process.env.NEXT_PUBLIC_USDC_MINT?.trim() ||
    SOLANA_ADDRESSES.mints.usdc
  );
}
