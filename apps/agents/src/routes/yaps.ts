/**
 * Standalone Yaps API router.
 * Completely isolated from Doblo's agent pipeline (scout/critic/trader/warden) and Stan.
 * Reuses only: Doblo session auth, Doblo Balance atomic RPCs, and off-chain pm-AMM math.
 */
import { randomBytes } from 'node:crypto';
import {
  YAP_DEFAULT_FEE_BPS,
  YAP_DURATION_SECONDS,
  YAP_MAX_SEED_USD,
  YAP_MAX_TRADE_USD,
  YAP_MIN_SEED_USD,
  YAP_MIN_TRADE_USD,
  initYapPool,
  quoteYapTrade,
  type YapDurationPreset,
  type YapOutcome,
  type YapPositionRecord,
  type YapRecord,
  type YapTradeAction,
  type YapTradeRecord,
  type YapWhitelistRecord,
  type YapWithContext,
} from '@doomorbloom/shared';
import { PublicKey } from '@solana/web3.js';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';
import { HttpError, requireAuthenticatedWallet } from '../lib/auth.js';
import {
  creditSolWalletBalance,
  finalizeSolWalletDebit,
  getSupabaseClient,
  insertSolWalletTransaction,
  lockSolWalletBalance,
  refundSolWalletLocked,
} from '../lib/supabase.js';

const PubkeySchema = z.string().trim().refine((v) => {
  try {
    new PublicKey(v);
    return true;
  } catch {
    return false;
  }
}, 'Invalid Solana base58 public key');

const CreateYapSchema = z.object({
  userAddress: PubkeySchema,
  question: z.string().trim().min(5, 'Question must be at least 5 characters').max(180, 'Question must be 180 characters or fewer'),
  seedLiquidityUsd: z.number().finite().min(YAP_MIN_SEED_USD).max(YAP_MAX_SEED_USD),
  durationPreset: z.enum(['1d', '1w', '1m']),
  accessMode: z.enum(['open', 'whitelisted']),
  whitelistAddresses: z.array(PubkeySchema).max(100).optional(),
});

const TradeYapSchema = z.object({
  userAddress: PubkeySchema,
  action: z.enum(['BUY_YES', 'BUY_NO', 'SELL_YES', 'SELL_NO']),
  amount: z.number().finite().positive(),
  inviteCode: z.string().trim().min(4).max(32).optional(),
});

const ResolveYapSchema = z.object({
  userAddress: PubkeySchema,
  outcome: z.enum(['YES', 'NO', 'VOID']),
});

const JoinYapSchema = z.object({
  userAddress: PubkeySchema,
  inviteCode: z.string().trim().min(4).max(32),
});

const AddWhitelistSchema = z.object({
  userAddress: PubkeySchema,
  wallets: z.array(PubkeySchema).min(1).max(100),
});

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function normalizeYap(row: Record<string, unknown>): YapRecord {
  return {
    id: String(row.id),
    creator_address: String(row.creator_address),
    question: String(row.question),
    access_mode: row.access_mode === 'whitelisted' ? 'whitelisted' : 'open',
    invite_code: typeof row.invite_code === 'string' ? row.invite_code : null,
    duration_preset: (row.duration_preset as YapDurationPreset) ?? '1w',
    seed_liquidity_usdc: toNum(row.seed_liquidity_usdc),
    l_param: toNum(row.l_param),
    reserve_yes: toNum(row.reserve_yes),
    reserve_no: toNum(row.reserve_no),
    yes_price: toNum(row.yes_price),
    fee_bps: Math.round(toNum(row.fee_bps)),
    accrued_fees_usdc: toNum(row.accrued_fees_usdc),
    volume_usdc: toNum(row.volume_usdc),
    trade_count: Math.round(toNum(row.trade_count)),
    status: (row.status as YapRecord['status']) ?? 'OPEN',
    resolved_outcome: (row.resolved_outcome as YapOutcome | null) ?? null,
    creator_payout_usdc: toNum(row.creator_payout_usdc),
    expires_at: String(row.expires_at),
    resolved_at: typeof row.resolved_at === 'string' ? row.resolved_at : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function normalizePosition(row: Record<string, unknown>): YapPositionRecord {
  return {
    id: String(row.id),
    yap_id: String(row.yap_id),
    wallet_address: String(row.wallet_address),
    yes_shares: toNum(row.yes_shares),
    no_shares: toNum(row.no_shares),
    cost_basis_usdc: toNum(row.cost_basis_usdc),
    payout_usdc: toNum(row.payout_usdc),
    settled: Boolean(row.settled),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function normalizeTrade(row: Record<string, unknown>): YapTradeRecord {
  return {
    id: String(row.id),
    yap_id: String(row.yap_id),
    wallet_address: String(row.wallet_address),
    action: row.action as YapTradeAction,
    usdc_amount: toNum(row.usdc_amount),
    shares_amount: toNum(row.shares_amount),
    fee_usdc: toNum(row.fee_usdc),
    avg_price: toNum(row.avg_price),
    price_after: toNum(row.price_after),
    created_at: String(row.created_at),
  };
}

function toMicroUsdc(usd: number): number {
  return Math.max(0, Math.round(usd * 1_000_000));
}

function generateInviteCode(): string {
  return randomBytes(5).toString('hex');
}

function handleError(err: unknown): { status: ContentfulStatusCode; message: string } {
  if (err instanceof HttpError) {
    return { status: err.status as ContentfulStatusCode, message: err.message };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('relation "sol_yaps" does not exist') || msg.includes('Could not find the table')) {
    return {
      status: 503,
      message: 'Yaps tables are not migrated yet. Run supabase/migrations/20261208_yaps.sql in Supabase.',
    };
  }
  return { status: 500, message: msg };
}

export const yapsRouter = new Hono();

/**
 * GET /api/yaps?userAddress=...&invite=...
 * Lists open Yaps + user's hosted / participated / whitelisted Yaps.
 */
yapsRouter.get('/', async (c) => {
  try {
    const sb = getSupabaseClient();
    const userAddress = c.req.query('userAddress')?.trim() || null;
    const inviteParam = c.req.query('invite')?.trim() || null;

    const [yapsRes, whitelistRes, positionsRes] = await Promise.all([
      sb.from('sol_yaps').select('*').order('created_at', { ascending: false }).limit(200),
      sb.from('sol_yap_whitelist').select('yap_id, wallet_address'),
      userAddress
        ? sb.from('sol_yap_positions').select('*').eq('wallet_address', userAddress)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (yapsRes.error) throw new Error(yapsRes.error.message);
    if (whitelistRes.error) throw new Error(whitelistRes.error.message);
    if (positionsRes.error) throw new Error(positionsRes.error.message);

    const allYaps = ((yapsRes.data ?? []) as Record<string, unknown>[]).map(normalizeYap);
    const whitelistRows = (whitelistRes.data ?? []) as Array<{ yap_id: string; wallet_address: string }>;
    const userPositionsByYap = new Map<string, YapPositionRecord>();
    for (const row of (positionsRes.data ?? []) as Record<string, unknown>[]) {
      const pos = normalizePosition(row);
      userPositionsByYap.set(pos.yap_id, pos);
    }

    const whitelistCountByYap = new Map<string, number>();
    const userWhitelistedYaps = new Set<string>();
    for (const wl of whitelistRows) {
      whitelistCountByYap.set(wl.yap_id, (whitelistCountByYap.get(wl.yap_id) ?? 0) + 1);
      if (userAddress && wl.wallet_address === userAddress) {
        userWhitelistedYaps.add(wl.yap_id);
      }
    }

    const visible: YapWithContext[] = [];
    for (const yap of allYaps) {
      const isCreator = Boolean(userAddress && yap.creator_address === userAddress);
      const userPosition = userPositionsByYap.get(yap.id) ?? null;
      const isWhitelisted =
        yap.access_mode === 'open' ||
        isCreator ||
        userWhitelistedYaps.has(yap.id) ||
        Boolean(inviteParam && yap.invite_code && yap.invite_code === inviteParam);

      // Hide private Yaps from users who are neither creator, whitelisted, participant, nor holding the invite link
      if (yap.access_mode === 'whitelisted' && !isCreator && !isWhitelisted && !userPosition) {
        continue;
      }

      visible.push({
        ...yap,
        // Only expose invite_code to the creator (or if caller already supplied it)
        invite_code: isCreator || (inviteParam && yap.invite_code === inviteParam) ? yap.invite_code : null,
        user_position: userPosition,
        is_whitelisted: isWhitelisted,
        whitelist_count: whitelistCountByYap.get(yap.id) ?? 0,
      });
    }

    return c.json({ ok: true, yaps: visible });
  } catch (err) {
    const { status, message } = handleError(err);
    return c.json({ error: message }, status);
  }
});

/**
 * GET /api/yaps/:id?userAddress=...&invite=...
 * Fetches a single Yap with recent trades and (for creator) whitelist members.
 */
yapsRouter.get('/:id', async (c) => {
  try {
    const sb = getSupabaseClient();
    const yapId = c.req.param('id').trim();
    const userAddress = c.req.query('userAddress')?.trim() || null;
    const inviteParam = c.req.query('invite')?.trim() || null;

    const { data: yapRow, error: yapErr } = await sb
      .from('sol_yaps')
      .select('*')
      .eq('id', yapId)
      .maybeSingle();
    if (yapErr) throw new Error(yapErr.message);
    if (!yapRow) return c.json({ error: 'Yap not found.' }, 404);

    const yap = normalizeYap(yapRow as Record<string, unknown>);
    const isCreator = Boolean(userAddress && yap.creator_address === userAddress);

    const [tradesRes, whitelistRes, posRes] = await Promise.all([
      sb
        .from('sol_yap_trades')
        .select('*')
        .eq('yap_id', yapId)
        .order('created_at', { ascending: false })
        .limit(40),
      sb.from('sol_yap_whitelist').select('*').eq('yap_id', yapId),
      userAddress
        ? sb
            .from('sol_yap_positions')
            .select('*')
            .eq('yap_id', yapId)
            .eq('wallet_address', userAddress)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (tradesRes.error) throw new Error(tradesRes.error.message);
    if (whitelistRes.error) throw new Error(whitelistRes.error.message);
    if (posRes.error) throw new Error(posRes.error.message);

    const whitelist = (whitelistRes.data ?? []) as YapWhitelistRecord[];
    const userPosition = posRes.data ? normalizePosition(posRes.data as Record<string, unknown>) : null;
    const isWhitelisted =
      yap.access_mode === 'open' ||
      isCreator ||
      Boolean(userAddress && whitelist.some((w) => w.wallet_address === userAddress)) ||
      Boolean(inviteParam && yap.invite_code && yap.invite_code === inviteParam);

    const contextYap: YapWithContext = {
      ...yap,
      invite_code: isCreator || (inviteParam && yap.invite_code === inviteParam) ? yap.invite_code : null,
      user_position: userPosition,
      is_whitelisted: isWhitelisted,
      whitelist_count: whitelist.length,
    };

    return c.json({
      ok: true,
      yap: contextYap,
      trades: ((tradesRes.data ?? []) as Record<string, unknown>[]).map(normalizeTrade),
      whitelist: isCreator ? whitelist : [],
    });
  } catch (err) {
    const { status, message } = handleError(err);
    return c.json({ error: message }, status);
  }
});

/**
 * POST /api/yaps
 * Creates a new Yap, seeds its static pm-AMM pool from creator's Doblo Balance.
 */
yapsRouter.post('/', async (c) => {
  let lockedUser: string | null = null;
  let lockedMicro = 0;

  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = CreateYapSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid Yap payload' }, 400);
    }

    const { userAddress, question, seedLiquidityUsd, durationPreset, accessMode, whitelistAddresses } =
      parsed.data;
    requireAuthenticatedWallet(c.req.header('authorization'), userAddress);

    const seedMicro = toMicroUsdc(seedLiquidityUsd);
    await lockSolWalletBalance(userAddress, seedMicro, YAP_MIN_SEED_USD);
    lockedUser = userAddress;
    lockedMicro = seedMicro;

    const pool = initYapPool(seedLiquidityUsd, YAP_DEFAULT_FEE_BPS);
    const expiresAt = new Date(Date.now() + YAP_DURATION_SECONDS[durationPreset] * 1000).toISOString();
    const inviteCode = accessMode === 'whitelisted' ? generateInviteCode() : null;

    const sb = getSupabaseClient();
    const { data: createdRow, error: createErr } = await sb
      .from('sol_yaps')
      .insert({
        creator_address: userAddress,
        question,
        access_mode: accessMode,
        invite_code: inviteCode,
        duration_preset: durationPreset,
        seed_liquidity_usdc: Number(seedLiquidityUsd.toFixed(6)),
        l_param: pool.lParam,
        reserve_yes: pool.reserveYes,
        reserve_no: pool.reserveNo,
        yes_price: 0.5,
        fee_bps: pool.feeBps,
        expires_at: expiresAt,
      })
      .select('*')
      .single();

    if (createErr || !createdRow) {
      throw new Error(createErr?.message ?? 'Failed to create Yap');
    }

    const yap = normalizeYap(createdRow as Record<string, unknown>);

    if (accessMode === 'whitelisted') {
      const uniqueWallets = new Set<string>([userAddress, ...(whitelistAddresses ?? [])]);
      const rows = Array.from(uniqueWallets).map((w) => ({
        yap_id: yap.id,
        wallet_address: w,
        added_by: 'creator' as const,
      }));
      const { error: wlErr } = await sb.from('sol_yap_whitelist').upsert(rows, {
        onConflict: 'yap_id,wallet_address',
      });
      if (wlErr) throw new Error(wlErr.message);
    }

    await finalizeSolWalletDebit(userAddress, seedMicro);
    lockedUser = null;
    lockedMicro = 0;

    await insertSolWalletTransaction({
      user_address: userAddress,
      type: 'bet_debit',
      usdc_amount_raw: seedMicro,
      usd_amount: seedLiquidityUsd,
      reference_id: yap.id,
      status: 'completed',
      metadata: {
        source: 'yap_seed',
        yapId: yap.id,
        question: yap.question,
      },
    });

    const result: YapWithContext = {
      ...yap,
      user_position: null,
      is_whitelisted: true,
      whitelist_count: accessMode === 'whitelisted' ? new Set([userAddress, ...(whitelistAddresses ?? [])]).size : 0,
    };

    return c.json({ ok: true, yap: result }, 201);
  } catch (err) {
    if (lockedUser && lockedMicro > 0) {
      await refundSolWalletLocked(lockedUser, lockedMicro).catch(() => undefined);
    }
    const { status, message } = handleError(err);
    return c.json({ error: message }, status);
  }
});

/**
 * POST /api/yaps/:id/join
 * Joins a whitelisted Yap using its invite code.
 */
yapsRouter.post('/:id/join', async (c) => {
  try {
    const yapId = c.req.param('id').trim();
    const raw = await c.req.json().catch(() => ({}));
    const parsed = JoinYapSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid join payload' }, 400);
    }

    const { userAddress, inviteCode } = parsed.data;
    requireAuthenticatedWallet(c.req.header('authorization'), userAddress);

    const sb = getSupabaseClient();
    const { data: yapRow, error: yapErr } = await sb
      .from('sol_yaps')
      .select('id, access_mode, invite_code')
      .eq('id', yapId)
      .maybeSingle();

    if (yapErr) throw new Error(yapErr.message);
    if (!yapRow) return c.json({ error: 'Yap not found.' }, 404);
    if (yapRow.access_mode !== 'whitelisted') {
      return c.json({ ok: true, alreadyOpen: true });
    }
    if (!yapRow.invite_code || yapRow.invite_code !== inviteCode) {
      return c.json({ error: 'Invalid invite code.' }, 403);
    }

    const { error: wlErr } = await sb.from('sol_yap_whitelist').upsert(
      {
        yap_id: yapId,
        wallet_address: userAddress,
        added_by: 'invite_link',
      },
      { onConflict: 'yap_id,wallet_address' },
    );
    if (wlErr) throw new Error(wlErr.message);

    return c.json({ ok: true, joined: true });
  } catch (err) {
    const { status, message } = handleError(err);
    return c.json({ error: message }, status);
  }
});

/**
 * POST /api/yaps/:id/whitelist
 * Creator adds wallet addresses to a whitelisted Yap.
 */
yapsRouter.post('/:id/whitelist', async (c) => {
  try {
    const yapId = c.req.param('id').trim();
    const raw = await c.req.json().catch(() => ({}));
    const parsed = AddWhitelistSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid whitelist payload' }, 400);
    }

    const { userAddress, wallets } = parsed.data;
    requireAuthenticatedWallet(c.req.header('authorization'), userAddress);

    const sb = getSupabaseClient();
    const { data: yapRow, error: yapErr } = await sb
      .from('sol_yaps')
      .select('id, creator_address, access_mode')
      .eq('id', yapId)
      .maybeSingle();

    if (yapErr) throw new Error(yapErr.message);
    if (!yapRow) return c.json({ error: 'Yap not found.' }, 404);
    if (yapRow.creator_address !== userAddress) {
      return c.json({ error: 'Only the Yap creator can manage the whitelist.' }, 403);
    }
    if (yapRow.access_mode !== 'whitelisted') {
      return c.json({ error: 'This Yap is open to everyone.' }, 400);
    }

    const rows = Array.from(new Set(wallets)).map((w) => ({
      yap_id: yapId,
      wallet_address: w,
      added_by: 'creator' as const,
    }));
    const { error: wlErr } = await sb.from('sol_yap_whitelist').upsert(rows, {
      onConflict: 'yap_id,wallet_address',
    });
    if (wlErr) throw new Error(wlErr.message);

    return c.json({ ok: true, added: rows.length });
  } catch (err) {
    const { status, message } = handleError(err);
    return c.json({ error: message }, status);
  }
});

/**
 * POST /api/yaps/:id/trade
 * Executes an off-chain pm-AMM buy or sell using the user's Doblo Balance.
 */
yapsRouter.post('/:id/trade', async (c) => {
  let lockedUser: string | null = null;
  let lockedMicro = 0;

  try {
    const yapId = c.req.param('id').trim();
    const raw = await c.req.json().catch(() => ({}));
    const parsed = TradeYapSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid trade payload' }, 400);
    }

    const { userAddress, action, amount, inviteCode } = parsed.data;
    requireAuthenticatedWallet(c.req.header('authorization'), userAddress);

    const isBuy = action === 'BUY_YES' || action === 'BUY_NO';
    if (isBuy && (amount < YAP_MIN_TRADE_USD || amount > YAP_MAX_TRADE_USD)) {
      return c.json(
        { error: `Trade size must be between $${YAP_MIN_TRADE_USD} and $${YAP_MAX_TRADE_USD}.` },
        400,
      );
    }

    const sb = getSupabaseClient();
    const { data: yapRow, error: yapErr } = await sb
      .from('sol_yaps')
      .select('*')
      .eq('id', yapId)
      .maybeSingle();
    if (yapErr) throw new Error(yapErr.message);
    if (!yapRow) return c.json({ error: 'Yap not found.' }, 404);

    const yap = normalizeYap(yapRow as Record<string, unknown>);
    if (yap.status !== 'OPEN') {
      return c.json({ error: 'This Yap is already resolved.' }, 400);
    }
    if (new Date(yap.expires_at).getTime() <= Date.now()) {
      return c.json({ error: 'This Yap has expired and is waiting for creator resolution.' }, 400);
    }

    // Access check for whitelisted Yaps
    if (yap.access_mode === 'whitelisted' && yap.creator_address !== userAddress) {
      const { data: wlRow } = await sb
        .from('sol_yap_whitelist')
        .select('wallet_address')
        .eq('yap_id', yapId)
        .eq('wallet_address', userAddress)
        .maybeSingle();

      if (!wlRow) {
        if (inviteCode && yap.invite_code && inviteCode === yap.invite_code) {
          await sb.from('sol_yap_whitelist').upsert(
            { yap_id: yapId, wallet_address: userAddress, added_by: 'invite_link' },
            { onConflict: 'yap_id,wallet_address' },
          );
        } else {
          return c.json({ error: 'This Yap is whitelisted. You need an invite to trade.' }, 403);
        }
      }
    }

    // Fetch existing user position
    const { data: posRow, error: posErr } = await sb
      .from('sol_yap_positions')
      .select('*')
      .eq('yap_id', yapId)
      .eq('wallet_address', userAddress)
      .maybeSingle();
    if (posErr) throw new Error(posErr.message);

    const existingPos = posRow ? normalizePosition(posRow as Record<string, unknown>) : null;
    const currentYes = existingPos?.yes_shares ?? 0;
    const currentNo = existingPos?.no_shares ?? 0;
    const currentCost = existingPos?.cost_basis_usdc ?? 0;

    if (action === 'SELL_YES' && amount > currentYes + 1e-6) {
      return c.json({ error: 'Not enough YES shares to sell.' }, 400);
    }
    if (action === 'SELL_NO' && amount > currentNo + 1e-6) {
      return c.json({ error: 'Not enough NO shares to sell.' }, 400);
    }

    const effectiveInput =
      action === 'SELL_YES'
        ? Math.min(amount, currentYes)
        : action === 'SELL_NO'
          ? Math.min(amount, currentNo)
          : amount;

    const quote = quoteYapTrade(
      {
        reserveYes: yap.reserve_yes,
        reserveNo: yap.reserve_no,
        lParam: yap.l_param,
        feeBps: yap.fee_bps,
      },
      action,
      effectiveInput,
    );

    if (isBuy) {
      const amountMicro = toMicroUsdc(quote.usdcAmount);
      await lockSolWalletBalance(userAddress, amountMicro, YAP_MIN_TRADE_USD);
      lockedUser = userAddress;
      lockedMicro = amountMicro;
    }

    const nextYesShares =
      action === 'BUY_YES'
        ? currentYes + quote.sharesAmount
        : action === 'SELL_YES'
          ? Math.max(0, currentYes - quote.sharesAmount)
          : currentYes;

    const nextNoShares =
      action === 'BUY_NO'
        ? currentNo + quote.sharesAmount
        : action === 'SELL_NO'
          ? Math.max(0, currentNo - quote.sharesAmount)
          : currentNo;

    const nextCostBasis = isBuy
      ? currentCost + quote.usdcAmount
      : Math.max(0, currentCost - quote.usdcAmount);

    const nowIso = new Date().toISOString();

    const { data: updatedYapRow, error: updYapErr } = await sb
      .from('sol_yaps')
      .update({
        reserve_yes: quote.nextReserveYes,
        reserve_no: quote.nextReserveNo,
        yes_price: quote.priceAfter,
        accrued_fees_usdc: yap.accrued_fees_usdc + quote.feeUsdc,
        volume_usdc: yap.volume_usdc + quote.usdcAmount,
        trade_count: yap.trade_count + 1,
        updated_at: nowIso,
      })
      .eq('id', yapId)
      .eq('status', 'OPEN')
      .select('*')
      .single();

    if (updYapErr || !updatedYapRow) {
      throw new Error(updYapErr?.message ?? 'Failed to update Yap pool state');
    }

    const { data: updatedPosRow, error: updPosErr } = await sb
      .from('sol_yap_positions')
      .upsert(
        {
          yap_id: yapId,
          wallet_address: userAddress,
          yes_shares: Number(nextYesShares.toFixed(6)),
          no_shares: Number(nextNoShares.toFixed(6)),
          cost_basis_usdc: Number(nextCostBasis.toFixed(6)),
          updated_at: nowIso,
        },
        { onConflict: 'yap_id,wallet_address' },
      )
      .select('*')
      .single();

    if (updPosErr || !updatedPosRow) {
      throw new Error(updPosErr?.message ?? 'Failed to update Yap position');
    }

    const { data: tradeRow, error: tradeErr } = await sb
      .from('sol_yap_trades')
      .insert({
        yap_id: yapId,
        wallet_address: userAddress,
        action,
        usdc_amount: Number(quote.usdcAmount.toFixed(6)),
        shares_amount: Number(quote.sharesAmount.toFixed(6)),
        fee_usdc: Number(quote.feeUsdc.toFixed(6)),
        avg_price: Number(quote.avgPrice.toFixed(6)),
        price_after: Number(quote.priceAfter.toFixed(6)),
      })
      .select('*')
      .single();

    if (tradeErr || !tradeRow) {
      throw new Error(tradeErr?.message ?? 'Failed to record Yap trade');
    }

    if (isBuy) {
      await finalizeSolWalletDebit(userAddress, lockedMicro);
      lockedUser = null;
      lockedMicro = 0;

      await insertSolWalletTransaction({
        user_address: userAddress,
        type: 'bet_debit',
        usdc_amount_raw: toMicroUsdc(quote.usdcAmount),
        usd_amount: quote.usdcAmount,
        reference_id: yapId,
        status: 'completed',
        metadata: {
          source: 'yap_trade',
          yapId,
          action,
          question: yap.question,
        },
      });
    } else {
      const creditMicro = toMicroUsdc(quote.usdcAmount);
      if (creditMicro > 0) {
        await creditSolWalletBalance(userAddress, creditMicro);
        await insertSolWalletTransaction({
          user_address: userAddress,
          type: 'winnings_credit',
          usdc_amount_raw: creditMicro,
          usd_amount: quote.usdcAmount,
          reference_id: yapId,
          status: 'completed',
          metadata: {
            source: 'yap_sell',
            yapId,
            action,
            question: yap.question,
          },
        });
      }
    }

    return c.json({
      ok: true,
      yap: normalizeYap(updatedYapRow as Record<string, unknown>),
      position: normalizePosition(updatedPosRow as Record<string, unknown>),
      trade: normalizeTrade(tradeRow as Record<string, unknown>),
      quote,
    });
  } catch (err) {
    if (lockedUser && lockedMicro > 0) {
      await refundSolWalletLocked(lockedUser, lockedMicro).catch(() => undefined);
    }
    const { status, message } = handleError(err);
    return c.json({ error: message }, status);
  }
});

/**
 * POST /api/yaps/:id/resolve
 * Creator resolves the Yap to YES, NO, or VOID and settles all Doblo Balances.
 */
yapsRouter.post('/:id/resolve', async (c) => {
  try {
    const yapId = c.req.param('id').trim();
    const raw = await c.req.json().catch(() => ({}));
    const parsed = ResolveYapSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid resolve payload' }, 400);
    }

    const { userAddress, outcome } = parsed.data;
    requireAuthenticatedWallet(c.req.header('authorization'), userAddress);

    const sb = getSupabaseClient();
    const { data: yapRow, error: yapErr } = await sb
      .from('sol_yaps')
      .select('*')
      .eq('id', yapId)
      .maybeSingle();
    if (yapErr) throw new Error(yapErr.message);
    if (!yapRow) return c.json({ error: 'Yap not found.' }, 404);

    const yap = normalizeYap(yapRow as Record<string, unknown>);
    if (yap.creator_address !== userAddress) {
      return c.json({ error: 'Only the Yap creator can resolve this market.' }, 403);
    }
    if (yap.status !== 'OPEN') {
      return c.json({ error: 'This Yap is already resolved.' }, 400);
    }

    const { data: posRows, error: posErr } = await sb
      .from('sol_yap_positions')
      .select('*')
      .eq('yap_id', yapId);
    if (posErr) throw new Error(posErr.message);

    const positions = ((posRows ?? []) as Record<string, unknown>[]).map(normalizePosition);

    const payouts: Array<{ pos: YapPositionRecord; payoutUsd: number }> = [];
    let creatorPayoutUsd = 0;

    if (outcome === 'YES') {
      for (const pos of positions) {
        payouts.push({ pos, payoutUsd: Math.max(0, pos.yes_shares) });
      }
      creatorPayoutUsd = Math.max(0, yap.reserve_yes + yap.accrued_fees_usdc);
    } else if (outcome === 'NO') {
      for (const pos of positions) {
        payouts.push({ pos, payoutUsd: Math.max(0, pos.no_shares) });
      }
      creatorPayoutUsd = Math.max(0, yap.reserve_no + yap.accrued_fees_usdc);
    } else {
      // VOID: refund each participant's net cost basis; remainder goes back to creator
      const totalCollateralYes = yap.reserve_yes + positions.reduce((s, p) => s + p.yes_shares, 0);
      const totalVault = Math.max(0, totalCollateralYes + yap.accrued_fees_usdc);
      const rawUserRefunds = positions.reduce((s, p) => s + Math.max(0, p.cost_basis_usdc), 0);
      const scale = rawUserRefunds > totalVault && rawUserRefunds > 0 ? totalVault / rawUserRefunds : 1;

      let totalDistributed = 0;
      for (const pos of positions) {
        const refund = Math.max(0, pos.cost_basis_usdc) * scale;
        totalDistributed += refund;
        payouts.push({ pos, payoutUsd: refund });
      }
      creatorPayoutUsd = Math.max(0, totalVault - totalDistributed);
    }

    const nextStatus: YapRecord['status'] =
      outcome === 'YES' ? 'RESOLVED_YES' : outcome === 'NO' ? 'RESOLVED_NO' : 'VOID';
    const nextYesPrice = outcome === 'YES' ? 1 : outcome === 'NO' ? 0 : yap.yes_price;
    const nowIso = new Date().toISOString();

    // Mark resolved first to prevent double-settlement
    const { data: updatedYapRow, error: updYapErr } = await sb
      .from('sol_yaps')
      .update({
        status: nextStatus,
        resolved_outcome: outcome,
        yes_price: nextYesPrice,
        creator_payout_usdc: Number(creatorPayoutUsd.toFixed(6)),
        resolved_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', yapId)
      .eq('status', 'OPEN')
      .select('*')
      .single();

    if (updYapErr || !updatedYapRow) {
      throw new Error(updYapErr?.message ?? 'Yap was already resolved.');
    }

    // Settle all participant payouts
    for (const { pos, payoutUsd } of payouts) {
      await sb
        .from('sol_yap_positions')
        .update({
          payout_usdc: Number(payoutUsd.toFixed(6)),
          settled: true,
          updated_at: nowIso,
        })
        .eq('id', pos.id);

      const micro = toMicroUsdc(payoutUsd);
      if (micro > 0) {
        await creditSolWalletBalance(pos.wallet_address, micro);
        await insertSolWalletTransaction({
          user_address: pos.wallet_address,
          type: outcome === 'VOID' ? 'bet_refund' : 'winnings_credit',
          usdc_amount_raw: micro,
          usd_amount: payoutUsd,
          reference_id: yapId,
          status: 'completed',
          metadata: {
            source: outcome === 'VOID' ? 'yap_refund' : 'yap_payout',
            yapId,
            outcome,
            question: yap.question,
          },
        });
      }
    }

    // Return remaining pool value + fees to creator
    const creatorMicro = toMicroUsdc(creatorPayoutUsd);
    if (creatorMicro > 0) {
      await creditSolWalletBalance(yap.creator_address, creatorMicro);
      await insertSolWalletTransaction({
        user_address: yap.creator_address,
        type: outcome === 'VOID' ? 'bet_refund' : 'winnings_credit',
        usdc_amount_raw: creatorMicro,
        usd_amount: creatorPayoutUsd,
        reference_id: yapId,
        status: 'completed',
        metadata: {
          source: outcome === 'VOID' ? 'yap_refund' : 'yap_lp_return',
          yapId,
          outcome,
          question: yap.question,
        },
      });
    }

    return c.json({
      ok: true,
      yap: normalizeYap(updatedYapRow as Record<string, unknown>),
      creatorPayoutUsd: Number(creatorPayoutUsd.toFixed(6)),
      settledPositions: payouts.length,
    });
  } catch (err) {
    const { status, message } = handleError(err);
    return c.json({ error: message }, status);
  }
});
