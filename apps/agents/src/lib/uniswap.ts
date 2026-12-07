import { AGENT_DISPLAY_NAMES, SEPOLIA_CHAIN_ID } from '@doomorbloom/shared';
import { getAddress, type Address, type Hex } from 'viem';

const UNISWAP_API_BASE = 'https://trade-api.gateway.uniswap.org/v1';

export interface UniswapSwapQuoteRequest {
  apiKey: string;
  tokenIn: Address;
  tokenOut: Address;
  amountRaw: bigint;
  swapper: Address;
  slippageTolerance?: number;
  agentEnsName?: string;
}

export interface UniswapSwapQuoteResult {
  routing: string;
  target: Address;
  data: Hex;
  value: bigint;
  expectedOutRaw: bigint;
  rawResponse: Record<string, unknown>;
}

interface QuoteApiResponse {
  routing?: string;
  requestId?: string;
  quote?: {
    output?: { amount?: string };
    [key: string]: unknown;
  };
  swapTransaction?: {
    to?: string;
    data?: string;
    value?: string;
  };
  errorCode?: string;
  detail?: string;
  [key: string]: unknown;
}

interface SwapApiResponse {
  swap?: {
    to?: string;
    data?: string;
    value?: string;
  };
  errorCode?: string;
  detail?: string;
  [key: string]: unknown;
}

/**
 * Fetches a Sepolia swap quote + calldata from the Uniswap Trading API with
 * `x-permit2-disabled: true` and `X-Agent-Info` so the Bloxchain smart account
 * can execute via standard ERC-20 `approve()` without Permit2 EOA signatures.
 */
export async function getUniswapSwapCalldata(
  input: UniswapSwapQuoteRequest,
): Promise<UniswapSwapQuoteResult> {
  const headers = {
    'Content-Type': 'application/json',
    'x-api-key': input.apiKey,
    'x-permit2-disabled': 'true',
    'X-Agent-Info': JSON.stringify({
      agent_id: input.agentEnsName ?? AGENT_DISPLAY_NAMES.trader.toLowerCase(),
      decision_origin: 'autonomous',
    }),
  };

  const quoteRes = await fetch(`${UNISWAP_API_BASE}/quote`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      tokenInChainId: SEPOLIA_CHAIN_ID,
      tokenOutChainId: SEPOLIA_CHAIN_ID,
      tokenIn: getAddress(input.tokenIn),
      tokenOut: getAddress(input.tokenOut),
      amount: input.amountRaw.toString(),
      type: 'EXACT_INPUT',
      swapper: getAddress(input.swapper),
      slippageTolerance: input.slippageTolerance ?? 5,
    }),
  });

  const quoteData = (await quoteRes.json()) as QuoteApiResponse;
  if (!quoteRes.ok) {
    throw new Error(`Uniswap /v1/quote failed (${quoteRes.status}): ${JSON.stringify(quoteData)}`);
  }

  let tx = quoteData.swapTransaction;
  let rawResponse: Record<string, unknown> = quoteData;

  // Fallback to /v1/swap if /v1/quote returned a quote object without inline swapTransaction
  if (!tx?.to || !tx?.data) {
    if (!quoteData.quote) {
      throw new Error(`Uniswap /v1/quote returned neither swapTransaction nor quote: ${JSON.stringify(quoteData)}`);
    }

    const swapRes = await fetch(`${UNISWAP_API_BASE}/swap`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        quote: quoteData.quote,
        simulateTransaction: false,
      }),
    });
    const swapData = (await swapRes.json()) as SwapApiResponse;
    if (!swapRes.ok || !swapData.swap?.to || !swapData.swap?.data) {
      throw new Error(`Uniswap /v1/swap failed (${swapRes.status}): ${JSON.stringify(swapData)}`);
    }
    tx = swapData.swap;
    rawResponse = { quote: quoteData, swap: swapData };
  }

  return {
    routing: quoteData.routing ?? 'CLASSIC',
    target: getAddress(tx.to!),
    data: tx.data as Hex,
    value: BigInt(tx.value ?? '0'),
    expectedOutRaw: BigInt(quoteData.quote?.output?.amount ?? '0'),
    rawResponse,
  };
}
