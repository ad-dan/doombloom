import {
  Connection,
  TransactionExpiredBlockheightExceededError,
  TransactionExpiredTimeoutError,
  type Commitment,
  type ConnectionConfig,
  type RpcResponseAndContext,
  type SignatureResult,
  type TransactionConfirmationStrategy,
  type TransactionSignature,
} from '@solana/web3.js';
import rawAddresses from '../addresses.json' with { type: 'json' };

export const SOLANA_CLUSTER = 'devnet' as const;
export const SOLANA_DEFAULT_DEVNET_RPC = 'https://api.devnet.solana.com';

const DEFAULT_HTTP_CONFIRM_POLL_MS = 900;
const DEFAULT_HTTP_CONFIRM_TIMEOUT_MS = 60_000;

function isCommitmentSatisfied(
  actual: string | null | undefined,
  target: Commitment,
): boolean {
  if (!actual) return false;
  if (target === 'processed') {
    return actual === 'processed' || actual === 'confirmed' || actual === 'finalized';
  }
  if (target === 'finalized') {
    return actual === 'finalized';
  }
  return actual === 'confirmed' || actual === 'finalized';
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new Error('Transaction confirmation aborted'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Transaction confirmation aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Confirms a Solana transaction over pure HTTP JSON-RPC (`getSignatureStatuses` polling)
 * without opening a WebSocket (`wss://`) subscription.
 */
export async function confirmSignatureByPolling(
  connection: Connection,
  strategy: TransactionConfirmationStrategy | TransactionSignature,
  commitment?: Commitment,
  options?: { pollIntervalMs?: number; timeoutMs?: number },
): Promise<RpcResponseAndContext<SignatureResult>> {
  const signature = typeof strategy === 'string' ? strategy : strategy.signature;
  const abortSignal = typeof strategy === 'string' ? undefined : strategy.abortSignal;
  const lastValidBlockHeight =
    typeof strategy === 'string' || !('lastValidBlockHeight' in strategy)
      ? undefined
      : strategy.lastValidBlockHeight;

  const targetCommitment: Commitment = commitment ?? connection.commitment ?? 'confirmed';
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_HTTP_CONFIRM_POLL_MS;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_HTTP_CONFIRM_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;

  if (abortSignal?.aborted) {
    throw abortSignal.reason ?? new Error('Transaction confirmation aborted');
  }

  let pollCount = 0;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    pollCount += 1;
    try {
      const res = await connection.getSignatureStatuses([signature], {
        searchTransactionHistory: false,
      });
      const status = res.value[0];
      if (status) {
        if (status.err) {
          return { context: res.context, value: { err: status.err } };
        }
        if (isCommitmentSatisfied(status.confirmationStatus, targetCommitment)) {
          return { context: res.context, value: { err: null } };
        }
      }
      lastError = null;
    } catch (err) {
      lastError = err;
    }

    if (lastValidBlockHeight != null && pollCount % 3 === 0) {
      try {
        const blockHeight = await connection.getBlockHeight(targetCommitment);
        if (blockHeight > lastValidBlockHeight) {
          const finalCheck = await connection
            .getSignatureStatuses([signature], { searchTransactionHistory: false })
            .catch(() => null);
          const finalStatus = finalCheck?.value[0];
          if (finalStatus) {
            if (finalStatus.err) {
              return { context: finalCheck.context, value: { err: finalStatus.err } };
            }
            if (isCommitmentSatisfied(finalStatus.confirmationStatus, targetCommitment)) {
              return { context: finalCheck.context, value: { err: null } };
            }
          }
          throw new TransactionExpiredBlockheightExceededError(signature);
        }
      } catch (err) {
        if (err instanceof TransactionExpiredBlockheightExceededError) {
          throw err;
        }
      }
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    await sleepWithAbort(Math.min(pollIntervalMs, remainingMs), abortSignal);
  }

  if (lastError instanceof Error) {
    throw lastError;
  }
  throw new TransactionExpiredTimeoutError(signature, Math.round(timeoutMs / 1000));
}

/**
 * Creates a `@solana/web3.js` Connection whose `confirmTransaction` always uses
 * HTTP `getSignatureStatuses` polling rather than opening `wss://`.
 */
export function createHttpOnlySolanaConnection(
  endpoint: string,
  commitmentOrConfig: Commitment | ConnectionConfig = 'confirmed',
): Connection {
  const connection = new Connection(endpoint, commitmentOrConfig);
  connection.confirmTransaction = ((
    strategy: TransactionConfirmationStrategy | TransactionSignature,
    commitment?: Commitment,
  ) => confirmSignatureByPolling(connection, strategy, commitment)) as Connection['confirmTransaction'];
  return connection;
}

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
