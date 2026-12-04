import {
  SEPOLIA_ADDRESSES,
  SEPOLIA_CHAIN_ID,
  type ThesisStance,
  type X402Challenge,
  type X402PaymentHeader,
} from '@doomorbloom/shared';
import {
  decodeEventLog,
  erc20Abi,
  formatUnits,
  getAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { z } from 'zod';
import { getX402ReceiptByTxHash } from './supabase.js';

export const X402_DEFAULT_AMOUNT_RAW = 100_000n; // 0.1 Sepolia USDC (6 decimals)
export const X402_NETWORK = 'eip155:11155111' as const;

const X402PaymentPayloadSchema = z.object({
  txHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  chainId: z.number().int().optional(),
  payer: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
});

const inFlightX402TxHashes = new Set<string>();

export class X402VerificationError extends Error {
  readonly code:
    | 'INVALID_HEADER'
    | 'WRONG_CHAIN'
    | 'ALREADY_REDEEMED'
    | 'IN_FLIGHT'
    | 'TX_FAILED'
    | 'NO_MATCHING_TRANSFER';

  constructor(
    code:
      | 'INVALID_HEADER'
      | 'WRONG_CHAIN'
      | 'ALREADY_REDEEMED'
      | 'IN_FLIGHT'
      | 'TX_FAILED'
      | 'NO_MATCHING_TRANSFER',
    message: string,
  ) {
    super(message);
    this.name = 'X402VerificationError';
    this.code = code;
  }
}

export function getX402RequiredAmountRaw(): bigint {
  const configured = process.env.X402_PRICE_USDC_RAW?.trim();
  if (configured && /^\d+$/.test(configured)) {
    const parsed = BigInt(configured);
    if (parsed > 0n) return parsed;
  }
  return X402_DEFAULT_AMOUNT_RAW;
}

export function buildX402Challenge(params: {
  payTo: Address;
  resource: string;
  topic: string;
  stance: ThesisStance;
  amountRaw?: bigint;
}): X402Challenge {
  const amountRaw = params.amountRaw ?? getX402RequiredAmountRaw();
  return {
    scheme: 'exact',
    network: X402_NETWORK,
    asset: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
    payTo: getAddress(params.payTo),
    maxAmountRequired: amountRaw.toString(),
    resource: params.resource,
    description: `Pay ${formatUnits(amountRaw, 6)} Sepolia USDC for Seekoor + Doomoor audited Polymarket thesis on "${params.topic}" (${params.stance.toUpperCase()}).`,
  };
}

export function encodeX402HeaderJson(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

/**
 * Decodes `X-PAYMENT` header (`base64(JSON)` or raw JSON) into normalized `{ txHash, chainId, payer }`.
 */
export function parseX402PaymentHeader(rawHeader: string): X402PaymentHeader {
  const trimmed = rawHeader.trim();
  if (!trimmed) {
    throw new X402VerificationError('INVALID_HEADER', 'Empty X-PAYMENT header');
  }

  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      jsonText = Buffer.from(trimmed, 'base64').toString('utf8');
    } catch {
      throw new X402VerificationError('INVALID_HEADER', 'X-PAYMENT header is not valid base64');
    }
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonText);
  } catch {
    throw new X402VerificationError(
      'INVALID_HEADER',
      'X-PAYMENT header must decode to JSON { txHash, chainId, payer }',
    );
  }

  const parsed = X402PaymentPayloadSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    throw new X402VerificationError(
      'INVALID_HEADER',
      `Invalid X-PAYMENT payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }

  const chainId = parsed.data.chainId ?? SEPOLIA_CHAIN_ID;
  if (chainId !== SEPOLIA_CHAIN_ID) {
    throw new X402VerificationError(
      'WRONG_CHAIN',
      `Unsupported chainId ${chainId}; expected Sepolia (${SEPOLIA_CHAIN_ID})`,
    );
  }

  return {
    txHash: parsed.data.txHash.toLowerCase() as Hex,
    chainId,
    payer: getAddress(parsed.data.payer),
  };
}

export interface VerifiedX402Payment {
  txHash: Hex;
  payer: Address;
  payTo: Address;
  asset: Address;
  amountRaw: bigint;
  blockNumber: bigint;
}

/**
 * Verifies a Sepolia USDC `Transfer` to `expectedPayTo` on-chain via `viem` and ensures
 * the transaction hash has not been redeemed previously in `x402_receipts`.
 */
export async function verifyX402SepoliaPayment(params: {
  publicClient: PublicClient;
  payment: X402PaymentHeader;
  expectedPayTo: Address;
  minAmountRaw?: bigint;
}): Promise<VerifiedX402Payment> {
  const txHash = params.payment.txHash.toLowerCase() as Hex;
  const expectedPayTo = getAddress(params.expectedPayTo);
  const expectedPayer = getAddress(params.payment.payer);
  const usdcAddress = getAddress(SEPOLIA_ADDRESSES.tokens.usdc);
  const minAmountRaw = params.minAmountRaw ?? getX402RequiredAmountRaw();

  const existingReceipt = await getX402ReceiptByTxHash(txHash);
  if (existingReceipt) {
    throw new X402VerificationError(
      'ALREADY_REDEEMED',
      `x402 payment txHash ${txHash} has already been spent`,
    );
  }

  let receipt;
  try {
    receipt = await params.publicClient.waitForTransactionReceipt({
      hash: txHash,
      timeout: 20_000,
    });
  } catch (err) {
    throw new X402VerificationError(
      'TX_FAILED',
      `Could not confirm Sepolia tx ${txHash}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (receipt.status !== 'success') {
    throw new X402VerificationError('TX_FAILED', `Sepolia tx ${txHash} reverted on-chain`);
  }

  let matchedAmount: bigint | null = null;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== usdcAddress.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: erc20Abi,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName !== 'Transfer') continue;

      const from = getAddress(decoded.args.from);
      const to = getAddress(decoded.args.to);
      const value = decoded.args.value;

      if (
        to.toLowerCase() === expectedPayTo.toLowerCase() &&
        from.toLowerCase() === expectedPayer.toLowerCase() &&
        value > 0n
      ) {
        matchedAmount = matchedAmount === null ? value : matchedAmount + value;
      }
    } catch {
      // skip unrelated or non-standard logs
    }
  }

  if (matchedAmount === null || matchedAmount < minAmountRaw) {
    throw new X402VerificationError(
      'NO_MATCHING_TRANSFER',
      `No Sepolia USDC Transfer >= ${formatUnits(minAmountRaw, 6)} USDC from ${expectedPayer} to ${expectedPayTo} found in tx ${txHash}`,
    );
  }

  return {
    txHash,
    payer: expectedPayer,
    payTo: expectedPayTo,
    asset: usdcAddress,
    amountRaw: matchedAmount,
    blockNumber: receipt.blockNumber,
  };
}

/**
 * Serializes concurrent redemptions of the same `txHash` within this process so two
 * parallel requests cannot pass `getX402ReceiptByTxHash` simultaneously.
 */
export async function withX402TxLock<T>(txHash: string, fn: () => Promise<T>): Promise<T> {
  const key = txHash.toLowerCase();
  if (inFlightX402TxHashes.has(key)) {
    throw new X402VerificationError(
      'IN_FLIGHT',
      `x402 payment txHash ${key} is currently being verified`,
    );
  }
  inFlightX402TxHashes.add(key);
  try {
    return await fn();
  } finally {
    inFlightX402TxHashes.delete(key);
  }
}
