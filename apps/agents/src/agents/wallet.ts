import type {
  PrepareDepositResponse,
  SolWalletTransactionRecord,
  WalletAccountOverviewResponse,
  WalletAccountSummary,
} from '@doomorbloom/shared';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import { HttpError } from '../lib/auth.js';
import { compileInstructionsToV0Tx } from '../lib/pm-amm.js';
import {
  appendAgentLog,
  creditSolWalletBalance,
  ensureSolWalletAccount,
  finalizeSolWalletDebit,
  formatWalletAccountSummary,
  getSolWalletTransactionByHashAndType,
  getSolWalletTransactions,
  insertSolWalletTransaction,
  lockSolWalletBalance,
  refundSolWalletLocked,
  updateSolWalletTransaction,
} from '../lib/supabase.js';
import type { WardenService } from './warden.js';

export async function getWalletAccountOverview(
  warden: WardenService,
  userAddress: string,
): Promise<WalletAccountOverviewResponse> {
  const [accountRow, transactions] = await Promise.all([
    ensureSolWalletAccount(userAddress),
    getSolWalletTransactions(userAddress, 30),
  ]);
  return {
    account: formatWalletAccountSummary(accountRow),
    vaultAddress: warden.getWardenPubkey(),
    transactions,
  };
}

export async function prepareWalletDepositTx(params: {
  warden: WardenService;
  userAddress: string;
  amountUsd: number;
}): Promise<PrepareDepositResponse> {
  if (!Number.isFinite(params.amountUsd) || params.amountUsd < 1 || params.amountUsd > 10_000) {
    throw new HttpError(400, 'Deposit amount must be between $1 and $10,000 USDC.');
  }
  const wardenPubStr = params.warden.getWardenPubkey();
  if (!wardenPubStr || !params.warden.getWardenKeypair()) {
    throw new HttpError(500, 'Doblo Vault (WARDEN_KEYPAIR) is not configured on backend.');
  }

  const userPubkey = new PublicKey(params.userAddress);
  const wardenPubkey = new PublicKey(wardenPubStr);
  const mint = params.warden.readClient.collateralMint;
  const amountMicro = Math.round(params.amountUsd * 1_000_000);

  const userAta = getAssociatedTokenAddressSync(
    mint,
    userPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  const vaultAta = getAssociatedTokenAddressSync(
    mint,
    wardenPubkey,
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );

  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(
      userPubkey,
      vaultAta,
      wardenPubkey,
      mint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createTransferInstruction(
      userAta,
      vaultAta,
      userPubkey,
      BigInt(amountMicro),
      [],
      TOKEN_PROGRAM_ID,
    ),
  ];

  const built = await compileInstructionsToV0Tx({
    connection: params.warden.connection,
    payer: userPubkey,
    instructions: ixs,
    computeUnitLimit: 120_000,
  });

  let simulationOk = false;
  let simulationWarning: string | null = null;
  try {
    const sim = await params.warden.connection.simulateTransaction(built.tx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    if (sim.value.err) {
      simulationWarning = `Preflight note: ${JSON.stringify(sim.value.err)} (check Devnet mUSDC & SOL balance).`;
    } else {
      simulationOk = true;
    }
  } catch (err) {
    simulationWarning = `Preflight skipped: ${err instanceof Error ? err.message : String(err)}`;
  }

  return {
    userAddress: params.userAddress,
    vaultAddress: wardenPubStr,
    amountUsd: params.amountUsd,
    serializedTx: Buffer.from(built.tx.serialize()).toString('base64'),
    recentBlockhash: built.recentBlockhash,
    simulationOk,
    simulationWarning,
  };
}

export async function confirmWalletDepositTx(params: {
  warden: WardenService;
  userAddress: string;
  signature: string;
}): Promise<{
  alreadyProcessed: boolean;
  creditedUsdc: number;
  transaction: SolWalletTransactionRecord | null;
  account: WalletAccountSummary;
}> {
  const existing = await getSolWalletTransactionByHashAndType(params.signature, 'deposit');
  if (existing && existing.status === 'completed') {
    const accountRow = await ensureSolWalletAccount(params.userAddress);
    return {
      alreadyProcessed: true,
      creditedUsdc: Number(existing.usd_amount),
      transaction: existing,
      account: formatWalletAccountSummary(accountRow),
    };
  }

  const wardenPubStr = params.warden.getWardenPubkey();
  if (!wardenPubStr) {
    throw new HttpError(500, 'Doblo Vault (WARDEN_KEYPAIR) is not configured on backend.');
  }

  const tx = await params.warden.waitForConfirmedTransaction(params.signature);
  const usdcMintStr = params.warden.readClient.collateralMint.toBase58();

  const preByIdx = new Map<number, number>();
  for (const pre of tx?.meta?.preTokenBalances ?? []) {
    if (pre.mint === usdcMintStr) {
      preByIdx.set(pre.accountIndex, Number(pre.uiTokenAmount.uiAmountString ?? 0));
    }
  }

  let sentUsdc = 0;
  let receivedUsdc = 0;
  for (const post of tx?.meta?.postTokenBalances ?? []) {
    if (post.mint !== usdcMintStr) continue;
    const before = preByIdx.get(post.accountIndex) ?? 0;
    const after = Number(post.uiTokenAmount.uiAmountString ?? 0);
    if (post.owner === params.userAddress) {
      sentUsdc += Math.max(0, before - after);
    }
    if (post.owner === wardenPubStr) {
      receivedUsdc += Math.max(0, after - before);
    }
  }

  const creditedUsdc = Number(Math.min(sentUsdc, receivedUsdc).toFixed(6));
  const creditedRaw = Math.floor(creditedUsdc * 1_000_000);
  if (creditedRaw <= 0) {
    throw new HttpError(
      400,
      'No verified mUSDC transfer from your wallet to the Doblo vault found in transaction.',
    );
  }

  const inserted = await insertSolWalletTransaction({
    user_address: params.userAddress,
    type: 'deposit',
    token_address: usdcMintStr,
    token_symbol: 'USDC',
    usdc_amount_raw: creditedRaw,
    usd_amount: creditedUsdc,
    tx_hash: params.signature,
    status: 'completed',
    metadata: { source: 'onchain_deposit' },
  });

  if (inserted.duplicate) {
    const accountRow = await ensureSolWalletAccount(params.userAddress);
    const dupTx = await getSolWalletTransactionByHashAndType(params.signature, 'deposit');
    return {
      alreadyProcessed: true,
      creditedUsdc: dupTx ? Number(dupTx.usd_amount) : creditedUsdc,
      transaction: dupTx,
      account: formatWalletAccountSummary(accountRow),
    };
  }

  const accountRow = await creditSolWalletBalance(params.userAddress, creditedRaw);

  await appendAgentLog({
    agentRole: 'warden',
    eventType: 'wallet_deposit',
    message: `Credited $${creditedUsdc.toFixed(2)} mUSDC deposit to ${params.userAddress.slice(0, 6)}... Doblo balance.`,
    txHash: params.signature,
    metadata: {
      userAddress: params.userAddress,
      creditedUsdc,
      source: 'onchain_deposit',
    },
  });

  return {
    alreadyProcessed: false,
    creditedUsdc,
    transaction: inserted.row,
    account: formatWalletAccountSummary(accountRow),
  };
}

export async function withdrawFromWallet(params: {
  warden: WardenService;
  userAddress: string;
  amountUsd: number;
}): Promise<{
  signature: string;
  withdrawnUsdc: number;
  account: WalletAccountSummary;
}> {
  if (!Number.isFinite(params.amountUsd) || params.amountUsd < 0.5 || params.amountUsd > 10_000) {
    throw new HttpError(400, 'Withdrawal amount must be between $0.50 and $10,000 USDC.');
  }
  if (!params.warden.getWardenKeypair()) {
    throw new HttpError(500, 'Doblo Vault (WARDEN_KEYPAIR) is not configured on backend.');
  }

  const amountUsd = Number(params.amountUsd.toFixed(6));
  const amountRaw = Math.round(amountUsd * 1_000_000);

  const wardenBal = await params.warden.getWardenBalances();
  if (wardenBal.usdc < amountUsd) {
    throw new HttpError(
      503,
      `Doblo vault liquidity (${wardenBal.usdc.toFixed(2)} mUSDC) is temporarily below ${amountUsd.toFixed(2)} mUSDC.`,
    );
  }
  if (wardenBal.sol < 0.01) {
    throw new HttpError(503, 'Doblo vault SOL balance is too low to broadcast withdrawal.');
  }

  await lockSolWalletBalance(params.userAddress, amountRaw, 0.5);

  const mintStr = params.warden.readClient.collateralMint.toBase58();
  const { row: txRow } = await insertSolWalletTransaction({
    user_address: params.userAddress,
    type: 'withdrawal',
    token_address: mintStr,
    token_symbol: 'USDC',
    usdc_amount_raw: amountRaw,
    usd_amount: amountUsd,
    status: 'pending',
    metadata: { source: 'withdrawal' },
  });

  try {
    const sig = await params.warden.transferWardenUsdcToUser(
      new PublicKey(params.userAddress),
      amountUsd,
    );
    if (!sig) {
      throw new Error('Withdrawal transfer returned no transaction signature.');
    }

    const accountRow = await finalizeSolWalletDebit(params.userAddress, amountRaw);
    if (txRow) {
      await updateSolWalletTransaction(txRow.id, {
        status: 'completed',
        tx_hash: sig,
      }).catch(() => undefined);
    }

    await appendAgentLog({
      agentRole: 'warden',
      eventType: 'wallet_withdraw',
      message: `Sent $${amountUsd.toFixed(2)} mUSDC withdrawal from Doblo vault to ${params.userAddress.slice(0, 6)}...`,
      txHash: sig,
      metadata: { userAddress: params.userAddress, withdrawnUsdc: amountUsd },
    });

    return {
      signature: sig,
      withdrawnUsdc: amountUsd,
      account: formatWalletAccountSummary(accountRow),
    };
  } catch (err) {
    await refundSolWalletLocked(params.userAddress, amountRaw).catch((refundErr) => {
      console.error('CRITICAL: Failed refunding locked withdrawal:', refundErr);
    });
    if (txRow) {
      await updateSolWalletTransaction(txRow.id, {
        status: 'failed',
        metadata: {
          source: 'withdrawal',
          error: err instanceof Error ? err.message : String(err),
        },
      }).catch(() => undefined);
    }
    throw err;
  }
}

export async function creditFaucetToWallet(params: {
  warden: WardenService;
  userAddress: string;
  targetUsdc?: number;
}): Promise<{
  alreadyFunded: boolean;
  amount: number;
  signature: string | null;
  account: WalletAccountSummary;
}> {
  const targetUsdc = params.targetUsdc ?? 25;
  const currentRow = await ensureSolWalletAccount(params.userAddress);
  const currentAvail = Number(currentRow.available_usdc_raw ?? 0) / 1_000_000;
  const needUsdc =
    currentAvail < targetUsdc ? Number((targetUsdc - currentAvail).toFixed(6)) : 0;

  if (needUsdc <= 0) {
    return {
      alreadyFunded: true,
      amount: 0,
      signature: null,
      account: formatWalletAccountSummary(currentRow),
    };
  }

  const wardenBal = await params.warden.getWardenBalances();
  if (wardenBal.usdc < needUsdc) {
    throw new HttpError(
      503,
      `Doblo vault mUSDC balance (${wardenBal.usdc.toFixed(2)}) is below ${needUsdc.toFixed(2)} mUSDC.`,
    );
  }

  const creditRaw = Math.floor(needUsdc * 1_000_000);
  const accountRow = await creditSolWalletBalance(params.userAddress, creditRaw);
  const mintStr = params.warden.readClient.collateralMint.toBase58();

  await insertSolWalletTransaction({
    user_address: params.userAddress,
    type: 'deposit',
    token_address: mintStr,
    token_symbol: 'USDC',
    usdc_amount_raw: creditRaw,
    usd_amount: needUsdc,
    status: 'completed',
    metadata: { source: 'faucet' },
  });

  await appendAgentLog({
    agentRole: 'warden',
    eventType: 'faucet_mint',
    message: `Boomer credited $${needUsdc.toFixed(2)} Test USDC to ${params.userAddress.slice(0, 6)}... Doblo balance.`,
    txHash: null,
    metadata: { userAddress: params.userAddress, amount: needUsdc, source: 'faucet' },
  });

  return {
    alreadyFunded: false,
    amount: needUsdc,
    signature: null,
    account: formatWalletAccountSummary(accountRow),
  };
}
