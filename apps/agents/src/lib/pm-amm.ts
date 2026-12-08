import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type * as AnchorCoreTypes from '@anchor-lang/core';
import type * as PmAmmSdkTypes from '@pm-amm/sdk';
import { i80f48ToNumber, phi, phiInv } from '@pm-amm/sdk/math';
import {
  PREDICT_DEVNET_USDC_MINT,
  PREDICT_MARKET_ACCOUNT_SIZE,
  PREDICT_PM_AMM_PROGRAM_ID,
  PREDICT_PROTOCOL_DAO,
  SOLANA_DEFAULT_DEVNET_RPC,
  createHttpOnlySolanaConnection,
  fetchMarkets,
  marketState,
  minOutput,
  quoteSwap,
} from '@doomorbloom/shared';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
  AddressLookupTableAccount,
  AddressLookupTableProgram,
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SendTransactionError,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';

const require = createRequire(import.meta.url);
// @anchor-lang/core is CommonJS; loading via createRequire avoids ESM named-import failures under Node.
const anchorCore = require('@anchor-lang/core') as typeof AnchorCoreTypes;
const pmAmmSdk = require('@pm-amm/sdk') as typeof PmAmmSdkTypes;

export const { AnchorProvider, Wallet } = anchorCore;
export const { PmAmmClient, deriveLpPosition, deriveMarketPda, deriveYesMint, deriveNoMint } = pmAmmSdk;

export interface DevnetPmAmmMarket {
  marketPda: string;
  onchainMarketId: number;
  marketIdHex: string;
  yesMint: string;
  noMint: string;
  vaultPda: string;
  creatorAuthority: string;
  question: string;
  yesPrice: number;
  noPrice: number;
  reserveYes: number;
  reserveNo: number;
  lEff: number;
  lZero: number;
  endTs: number;
  expiryIso: string;
  secondsLeft: number;
  resolved: boolean;
  winner: 'yes' | 'no' | null;
  account: PmAmmSdkTypes.MarketAccount;
}

export function getSolanaConnection(): Connection {
  const rpcUrl = process.env.SOLANA_RPC_URL?.trim() || SOLANA_DEFAULT_DEVNET_RPC;
  return createHttpOnlySolanaConnection(rpcUrl, 'confirmed');
}

export function getProgramIds(): { programId: PublicKey; usdcMint: PublicKey } {
  const programId = new PublicKey(
    process.env.PM_AMM_PROGRAM_ID?.trim() || PREDICT_PM_AMM_PROGRAM_ID,
  );
  const usdcMint = new PublicKey(
    process.env.USDC_MINT?.trim() || PREDICT_DEVNET_USDC_MINT,
  );
  return { programId, usdcMint };
}

export function loadWardenKeypair(): Keypair | null {
  const raw = process.env.WARDEN_KEYPAIR?.trim();
  const candidates: string[] = [];
  if (raw) {
    candidates.push(raw);
  } else if (!process.env.RAILWAY_ENVIRONMENT) {
    const localDefault = path.join(os.homedir(), '.config', 'solana', 'id.json');
    if (fs.existsSync(localDefault)) {
      candidates.push(fs.readFileSync(localDefault, 'utf8').trim());
    }
  }

  for (const val of candidates) {
    try {
      if (val.startsWith('[')) {
        const bytes = Uint8Array.from(JSON.parse(val) as number[]);
        if (bytes.length === 64) {
          return Keypair.fromSecretKey(bytes);
        }
      }
      if (val.includes(',')) {
        const bytes = Uint8Array.from(
          val
            .split(',')
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isFinite(n)),
        );
        if (bytes.length === 64) {
          return Keypair.fromSecretKey(bytes);
        }
      }
      const b64 = Buffer.from(val, 'base64');
      if (b64.length === 64) {
        return Keypair.fromSecretKey(new Uint8Array(b64));
      }
    } catch {
      // Ignore malformed candidate and try next
    }
  }
  return null;
}

export function createReadOnlyPmAmmClient(
  connection = getSolanaConnection(),
): PmAmmSdkTypes.PmAmmClient {
  const { programId, usdcMint } = getProgramIds();
  return PmAmmClient.readOnly(connection, programId, usdcMint);
}

export function createWardenPmAmmClient(
  wardenKeypair: Keypair,
  connection = getSolanaConnection(),
): PmAmmSdkTypes.PmAmmClient {
  const { programId, usdcMint } = getProgramIds();
  const provider = new AnchorProvider(connection, new Wallet(wardenKeypair), {
    commitment: 'confirmed',
  });
  return PmAmmClient.fromProvider(provider, programId, usdcMint);
}

export function decodeMarketName(nameBytes: number[] | Uint8Array): string {
  return Buffer.from(nameBytes).toString('utf8').replace(/\0/g, '').trim();
}

export function marketIdToHex(marketId: number | bigint | string): string {
  return `pmamm:${String(marketId)}`;
}

export function deterministicSlugHex(seed: string): string {
  return createHash('sha256').update(seed.trim()).digest('hex').slice(0, 32);
}

export function safeBnToNumber(bn: { toString(): string } | bigint | number, fallback = 0): number {
  if (typeof bn === 'number') return Number.isFinite(bn) ? bn : fallback;
  try {
    const num = Number(bn.toString());
    return Number.isFinite(num) ? num : fallback;
  } catch {
    return fallback;
  }
}

export function toDevnetPmAmmMarket(
  client: PmAmmSdkTypes.PmAmmClient,
  marketPda: PublicKey,
  account: PmAmmSdkTypes.MarketAccount,
  nowSecs = Math.floor(Date.now() / 1000),
): DevnetPmAmmMarket {
  // Normalize huge third-party Devnet test timestamps so marketState() never overflows BN.toNumber()
  const rawEndTs = safeBnToNumber(account.endTs, 0);
  const rawLastAccrual = safeBnToNumber(account.lastAccrualTs, 0);
  const clampedEndTs = Math.min(Math.max(0, rawEndTs), 4_102_444_800); // cap at 2100-01-01
  const safeAccount =
    rawEndTs === clampedEndTs && rawLastAccrual <= 4_102_444_800
      ? account
      : ({
          ...account,
          endTs: new anchorCore.BN(clampedEndTs),
          lastAccrualTs: new anchorCore.BN(Math.min(Math.max(0, rawLastAccrual), clampedEndTs)),
        } as PmAmmSdkTypes.MarketAccount);

  const st = marketState(safeAccount, nowSecs);
  const marketIdNum = safeBnToNumber(account.marketId, 0);
  const endTs = clampedEndTs;
  return {
    marketPda: marketPda.toBase58(),
    onchainMarketId: marketIdNum,
    marketIdHex: marketIdToHex(account.marketId.toString()),
    yesMint: account.yesMint.toBase58(),
    noMint: account.noMint.toBase58(),
    vaultPda: account.vault.toBase58(),
    creatorAuthority: account.authority.toBase58(),
    question: decodeMarketName(account.name),
    yesPrice: Number(st.price.toFixed(4)),
    noPrice: Number((1 - st.price).toFixed(4)),
    reserveYes: st.x / 1e6,
    reserveNo: st.y / 1e6,
    lEff: st.lEff / 1e6,
    lZero: i80f48ToNumber(account.lZero) / 1e6,
    endTs,
    expiryIso: new Date(endTs * 1000).toISOString(),
    secondsLeft: st.secondsLeft,
    resolved: st.resolved,
    winner: st.winner,
    account: safeAccount,
  };
}

export function filterActiveDevnetMarkets(
  client: PmAmmSdkTypes.PmAmmClient,
  all: Array<{ publicKey: PublicKey; account: PmAmmSdkTypes.MarketAccount }>,
  opts?: { minLiquidityUsdc?: number; minSecondsLeft?: number },
): DevnetPmAmmMarket[] {
  const minLiq = opts?.minLiquidityUsdc ?? 2;
  const minSecs = opts?.minSecondsLeft ?? 300;
  const now = Math.floor(Date.now() / 1000);
  const out: DevnetPmAmmMarket[] = [];

  for (const entry of all) {
    try {
      const rawEndTs = safeBnToNumber(entry.account.endTs, 0);
      // Skip malformed/extreme third-party test timestamps (> year 2100 or <= 0)
      if (rawEndTs <= 0 || rawEndTs > 4_102_444_800) continue;
      const decoded = toDevnetPmAmmMarket(client, entry.publicKey, entry.account, now);
      if (decoded.resolved || decoded.secondsLeft < minSecs) continue;
      if (decoded.lEff < minLiq) continue;
      if (decoded.yesPrice < 0.02 || decoded.yesPrice > 0.98) continue;
      if (!decoded.question || decoded.question.length < 6) continue;
      out.push(decoded);
    } catch {
      // Skip malformed third-party Devnet test accounts safely
    }
  }

  out.sort((a, b) => b.lEff - a.lEff);
  return out;
}

export async function fetchActiveDevnetMarkets(
  client: PmAmmSdkTypes.PmAmmClient,
  opts?: { minLiquidityUsdc?: number; minSecondsLeft?: number },
): Promise<DevnetPmAmmMarket[]> {
  const all = await client.fetchAllMarkets(PREDICT_MARKET_ACCOUNT_SIZE);
  return filterActiveDevnetMarkets(client, all, opts);
}

export async function getWalletBalances(
  connection: Connection,
  owner: PublicKey,
  usdcMint: PublicKey,
): Promise<{ sol: number; usdc: number; usdcRaw: bigint }> {
  const usdcAta = getAssociatedTokenAddressSync(
    usdcMint,
    owner,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  const [lamports, ataInfo] = await Promise.all([
    connection.getBalance(owner, 'confirmed'),
    connection.getAccountInfo(usdcAta, 'confirmed'),
  ]);

  let usdcRaw = 0n;
  if (ataInfo && ataInfo.data.length >= 72) {
    usdcRaw = ataInfo.data.readBigUInt64LE(64);
  }

  return {
    sol: lamports / LAMPORTS_PER_SOL,
    usdc: Number(usdcRaw) / 1e6,
    usdcRaw,
  };
}

/**
 * Ensures the protocol DAO and market creator USDC fee ATAs exist on-chain before swap execution.
 * Only emits idempotent create instructions for missing accounts to save tx bytes.
 */
export async function buildMissingFeeAtaInstructions(params: {
  connection: Connection;
  payer: PublicKey;
  collateralMint: PublicKey;
  creatorAuthorities: PublicKey[];
}): Promise<TransactionInstruction[]> {
  const daoPubkey = new PublicKey(PREDICT_PROTOCOL_DAO);
  const owners = [daoPubkey, ...params.creatorAuthorities];
  const uniqueByOwner = new Map<string, { owner: PublicKey; ata: PublicKey }>();
  for (const owner of owners) {
    const key = owner.toBase58();
    if (uniqueByOwner.has(key)) continue;
    uniqueByOwner.set(key, {
      owner,
      ata: getAssociatedTokenAddressSync(
        params.collateralMint,
        owner,
        true,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
    });
  }

  const entries = Array.from(uniqueByOwner.values());
  const infos = await params.connection.getMultipleAccountsInfo(
    entries.map((e) => e.ata),
    'confirmed',
  );

  const ixs: TransactionInstruction[] = [];
  entries.forEach((entry, idx) => {
    if (!infos[idx]) {
      ixs.push(
        createAssociatedTokenAccountIdempotentInstruction(
          params.payer,
          entry.ata,
          entry.owner,
          params.collateralMint,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
      );
    }
  });
  return ixs;
}

export async function buildSwapInstructionsForLeg(params: {
  client: PmAmmSdkTypes.PmAmmClient;
  signer: PublicKey;
  marketPda: PublicKey;
  creatorAuthority?: PublicKey;
  direction: PmAmmSdkTypes.SwapDirection;
  amountInMicro: number;
  minOutputMicro: number;
  includeOutcomeAtas?: boolean;
}): Promise<TransactionInstruction[]> {
  const ixs: TransactionInstruction[] = [];
  if (params.includeOutcomeAtas !== false) {
    const yesMint = params.client.yesMint(params.marketPda);
    const noMint = params.client.noMint(params.marketPda);
    const yesAta = getAssociatedTokenAddressSync(
      yesMint,
      params.signer,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const noAta = getAssociatedTokenAddressSync(
      noMint,
      params.signer,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );

    // Predict pm-AMM requires BOTH YES and NO ATAs of the signer to exist for any swap direction
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        params.signer,
        yesAta,
        params.signer,
        yesMint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
      createAssociatedTokenAccountIdempotentInstruction(
        params.signer,
        noAta,
        params.signer,
        noMint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
    );
  }

  const swapIx = await params.client.ix.swap({
    signer: params.signer,
    market: params.marketPda,
    direction: params.direction,
    amountIn: params.amountInMicro,
    minOutput: params.minOutputMicro,
    creatorAuthority: params.creatorAuthority,
  });

  ixs.push(swapIx);
  return ixs;
}

/**
 * Estimates initial post-LP curve output when seeding an empty market and swapping in the same transaction.
 */
export function estimatePostSeedSwapOutputMicro(params: {
  depositMicro: number;
  swapAmountInMicro: number;
  initialPriceBps: number;
  direction: 'usdcToYes' | 'usdcToNo';
}): number {
  const p0 = Math.max(0.02, Math.min(0.98, params.initialPriceBps / 10_000));
  const feeIn = Math.floor((params.swapAmountInMicro * 200) / 10_000);
  const netIn = Math.max(0, params.swapAmountInMicro - feeIn);
  const z0 = phiInv(p0);
  const denom = phi(z0);
  const lEff = denom > 0 ? params.depositMicro / denom : params.depositMicro;
  const spotPrice = params.direction === 'usdcToYes' ? p0 : 1 - p0;
  const approxShares = spotPrice > 0 ? netIn / spotPrice : netIn;
  // Apply conservative impact buffer for newly seeded low-L pools
  const scaleFactor = lEff > 0 ? lEff / (lEff + netIn * 0.5) : 0.7;
  return Math.max(1, Math.floor(approxShares * scaleFactor * 0.9));
}

export async function buildDepositAndSwapInstructionsForLeg(params: {
  client: PmAmmSdkTypes.PmAmmClient;
  signer: PublicKey;
  marketPda: PublicKey;
  creatorAuthority?: PublicKey;
  direction: 'usdcToYes' | 'usdcToNo';
  depositMicro: number;
  swapAmountInMicro: number;
  minOutputMicro: number;
}): Promise<TransactionInstruction[]> {
  const depositIx = await params.client.ix.depositLiquidity({
    signer: params.signer,
    market: params.marketPda,
    amount: params.depositMicro,
    collateralMint: params.client.collateralMint,
  });
  const swapIxs = await buildSwapInstructionsForLeg({
    client: params.client,
    signer: params.signer,
    marketPda: params.marketPda,
    creatorAuthority: params.creatorAuthority,
    direction: params.direction,
    amountInMicro: params.swapAmountInMicro,
    minOutputMicro: params.minOutputMicro,
  });
  return [depositIx, ...swapIxs];
}

export const PM_AMM_HEAVY_COMPUTE_UNITS = 1_400_000;

export async function sendSignedV0TxWithLogs(
  connection: Connection,
  tx: VersionedTransaction,
): Promise<string> {
  try {
    return await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
    });
  } catch (err) {
    if (err instanceof SendTransactionError) {
      const logs = await err.getLogs(connection).catch(() => null);
      const logTail = logs?.length ? ` Logs: ${logs.slice(-8).join(' | ')}` : '';
      throw new Error(`${err.message}${logTail}`);
    }
    throw err;
  }
}

export async function buildMultiLegSwapVersionedTx(params: {
  connection: Connection;
  client: PmAmmSdkTypes.PmAmmClient;
  userPubkey: PublicKey;
  legs: Array<{
    marketPda: PublicKey;
    creatorAuthority?: PublicKey;
    direction: PmAmmSdkTypes.SwapDirection;
    amountInMicro: number;
    minOutputMicro: number;
    depositMicro?: number;
  }>;
  lookupTables?: AddressLookupTableAccount[];
  computeUnitLimit?: number;
  prependInstructions?: TransactionInstruction[];
}): Promise<{ tx: VersionedTransaction; recentBlockhash: string }> {
  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: params.computeUnitLimit ?? PM_AMM_HEAVY_COMPUTE_UNITS,
    }),
    ...(params.prependInstructions ?? []),
  ];

  for (const leg of params.legs) {
    if (leg.depositMicro && leg.depositMicro > 0 && (leg.direction === 'usdcToYes' || leg.direction === 'usdcToNo')) {
      const seededIxs = await buildDepositAndSwapInstructionsForLeg({
        client: params.client,
        signer: params.userPubkey,
        marketPda: leg.marketPda,
        creatorAuthority: leg.creatorAuthority,
        direction: leg.direction,
        depositMicro: leg.depositMicro,
        swapAmountInMicro: leg.amountInMicro,
        minOutputMicro: leg.minOutputMicro,
      });
      instructions.push(...seededIxs);
    } else {
      const legIxs = await buildSwapInstructionsForLeg({
        client: params.client,
        signer: params.userPubkey,
        marketPda: leg.marketPda,
        creatorAuthority: leg.creatorAuthority,
        direction: leg.direction,
        amountInMicro: leg.amountInMicro,
        minOutputMicro: leg.minOutputMicro,
      });
      instructions.push(...legIxs);
    }
  }

  const { blockhash } = await params.connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({
    payerKey: params.userPubkey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message(params.lookupTables);

  return {
    tx: new VersionedTransaction(msg),
    recentBlockhash: blockhash,
  };
}

export async function buildDepositOnlyVersionedTx(params: {
  connection: Connection;
  client: PmAmmSdkTypes.PmAmmClient;
  userPubkey: PublicKey;
  deposits: Array<{
    marketPda: PublicKey;
    depositMicro: number;
  }>;
  seedFeeMicro?: number;
  seedFeeRecipient?: PublicKey | null;
  lookupTables?: AddressLookupTableAccount[];
  computeUnitLimit?: number;
}): Promise<{ tx: VersionedTransaction; recentBlockhash: string }> {
  const instructions: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: params.computeUnitLimit ?? PM_AMM_HEAVY_COMPUTE_UNITS,
    }),
  ];

  if (params.seedFeeMicro && params.seedFeeMicro > 0 && params.seedFeeRecipient) {
    const { createTransferInstruction } = await import('@solana/spl-token');
    const userUsdcAta = getAssociatedTokenAddressSync(
      params.client.collateralMint,
      params.userPubkey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    const recipientUsdcAta = getAssociatedTokenAddressSync(
      params.client.collateralMint,
      params.seedFeeRecipient,
      true,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    );
    instructions.push(
      createAssociatedTokenAccountIdempotentInstruction(
        params.userPubkey,
        recipientUsdcAta,
        params.seedFeeRecipient,
        params.client.collateralMint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
      createTransferInstruction(
        userUsdcAta,
        recipientUsdcAta,
        params.userPubkey,
        BigInt(params.seedFeeMicro),
        [],
        TOKEN_PROGRAM_ID,
      ),
    );
  }

  for (const dep of params.deposits) {
    const ix = await params.client.ix.depositLiquidity({
      signer: params.userPubkey,
      market: dep.marketPda,
      amount: dep.depositMicro,
      collateralMint: params.client.collateralMint,
    });
    instructions.push(ix);
  }

  const { blockhash } = await params.connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({
    payerKey: params.userPubkey,
    recentBlockhash: blockhash,
    instructions,
  }).compileToV0Message(params.lookupTables);

  return {
    tx: new VersionedTransaction(msg),
    recentBlockhash: blockhash,
  };
}

export async function compileInstructionsToV0Tx(params: {
  connection: Connection;
  payer: PublicKey;
  instructions: TransactionInstruction[];
  lookupTables?: AddressLookupTableAccount[];
  computeUnitLimit?: number;
}): Promise<{ tx: VersionedTransaction; recentBlockhash: string }> {
  const fullIxs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: params.computeUnitLimit ?? PM_AMM_HEAVY_COMPUTE_UNITS,
    }),
    ...params.instructions,
  ];
  const { blockhash } = await params.connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({
    payerKey: params.payer,
    recentBlockhash: blockhash,
    instructions: fullIxs,
  }).compileToV0Message(params.lookupTables);
  return {
    tx: new VersionedTransaction(msg),
    recentBlockhash: blockhash,
  };
}

/**
 * Ensures all given Devnet market & mint addresses live inside a single Warden-owned ALT
 * so 3-4 leg v0 transactions stay under Solana's 1232-byte limit.
 */
export async function ensureSharedAddressLookupTable(params: {
  connection: Connection;
  wardenKeypair: Keypair;
  existingAltPubkey?: PublicKey | null;
  addresses: PublicKey[];
}): Promise<AddressLookupTableAccount | null> {
  const deduped = new Map<string, PublicKey>();
  for (const addr of params.addresses) {
    deduped.set(addr.toBase58(), addr);
  }
  const desired = Array.from(deduped.values());
  if (desired.length === 0) return null;

  let altPubkey = params.existingAltPubkey ?? null;
  let existingAccount: AddressLookupTableAccount | null = null;

  if (altPubkey) {
    const res = await params.connection.getAddressLookupTable(altPubkey);
    existingAccount = res.value;
    if (!existingAccount) {
      altPubkey = null;
    }
  }

  let modified = false;
  if (!altPubkey) {
    const slot = await params.connection.getSlot('finalized');
    const [createIx, newAltAddress] = AddressLookupTableProgram.createLookupTable({
      authority: params.wardenKeypair.publicKey,
      payer: params.wardenKeypair.publicKey,
      recentSlot: slot,
    });
    const { blockhash, lastValidBlockHeight } = await params.connection.getLatestBlockhash('confirmed');
    const msg = new TransactionMessage({
      payerKey: params.wardenKeypair.publicKey,
      recentBlockhash: blockhash,
      instructions: [createIx],
    }).compileToV0Message();
    const tx = new VersionedTransaction(msg);
    tx.sign([params.wardenKeypair]);
    const sig = await params.connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await params.connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    altPubkey = newAltAddress;
    modified = true;
  }

  const alreadySet = new Set(existingAccount?.state.addresses.map((a) => a.toBase58()) ?? []);
  const missing = desired.filter((a) => !alreadySet.has(a.toBase58()));

  // Append missing addresses in chunks of up to 20 per tx
  for (let i = 0; i < missing.length; i += 20) {
    const batch = missing.slice(i, i + 20);
    const extendIx = AddressLookupTableProgram.extendLookupTable({
      payer: params.wardenKeypair.publicKey,
      authority: params.wardenKeypair.publicKey,
      lookupTable: altPubkey,
      addresses: batch,
    });
    const { blockhash, lastValidBlockHeight } = await params.connection.getLatestBlockhash('confirmed');
    const msg = new TransactionMessage({
      payerKey: params.wardenKeypair.publicKey,
      recentBlockhash: blockhash,
      instructions: [extendIx],
    }).compileToV0Message();
    const tx = new VersionedTransaction(msg);
    tx.sign([params.wardenKeypair]);
    const sig = await params.connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await params.connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    modified = true;
  }

  if (modified) {
    // Allow 1-2 Devnet slots to advance so the extended ALT entries become active for v0 compilation
    await new Promise((r) => setTimeout(r, 900));
  }

  const fresh = await params.connection.getAddressLookupTable(altPubkey);
  return fresh.value;
}

export {
  PREDICT_MARKET_ACCOUNT_SIZE,
  fetchMarkets,
  marketState,
  minOutput,
  quoteSwap,
};
