import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { serve } from '@hono/node-server';
import {
  AGENT_DISPLAY_NAMES,
  PROTOCOL_MAX_BET_USD,
  PROTOCOL_MAX_STAN_USD,
  PROTOCOL_MIN_BET_USD,
  PROTOCOL_MIN_STAN_USD,
  type ThesisLegBlueprint,
} from '@doomorbloom/shared';
import { PublicKey } from '@solana/web3.js';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  confirmStanClaim,
  confirmStanExit,
  executeStanDepositFromBalance,
  getStanOverview,
  prepareStanClaim,
  prepareStanExitTx,
  previewStanTopic,
  rotateStaleStanPositions,
} from './agents/stan.js';
import {
  executeDepositTrade,
  executeSellPosition,
  prepareMultiLegTradeTx,
} from './agents/trader.js';
import {
  confirmWalletDepositTx,
  creditFaucetToWallet,
  getWalletAccountOverview,
  prepareWalletDepositTx,
  withdrawFromWallet,
} from './agents/wallet.js';
import { WardenService } from './agents/warden.js';
import {
  HttpError,
  createAuthChallenge,
  requireAuthenticatedWallet,
  verifyAuthChallenge,
} from './lib/auth.js';
import { runDraftPipeline } from './lib/draft-pipeline.js';
import { isJupiterPredictConfigured } from './lib/jupiter-predict.js';
import { getPriceOracleMode, isPythHermesKeyConfigured } from './lib/price-oracle.js';
import { getDailyThesisPrompts } from './lib/thesis-prompts.js';
import { appendAgentLog, getThesisById, updateThesis } from './lib/supabase.js';
import { yapsRouter } from './routes/yaps.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const app = new Hono();
app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  }),
);
app.route('/api/yaps', yapsRouter);

const warden = new WardenService();

const PubkeySchema = z.string().trim().refine((v) => {
  try {
    new PublicKey(v);
    return true;
  } catch {
    return false;
  }
}, 'Invalid Solana base58 public key');

const ResolverTrustSchema = z
  .object({
    authority: z.string().min(1),
    tier: z.enum(['SELF', 'VERIFIED', 'SCORED', 'UNTRUSTED', 'BLOCKED']),
    trustScore: z.number(),
    resolvedMarkets: z.number(),
    expiredMarkets: z.number(),
    abandonedMarkets: z.number(),
    oracleMismatches: z.number(),
  })
  .nullable()
  .optional();

const LegBlueprintSchema = z.object({
  conditionId: z.string().min(1),
  marketSlug: z.string().min(1),
  question: z.string().min(1),
  side: z.enum(['YES', 'NO']),
  entryPrice: z.number().finite().positive().max(1),
  weightBps: z.number().finite().positive(),
  rationale: z.string().min(1),
  sourceType: z.enum(['MIRRORED', 'CUSTOM_PYTH', 'CUSTOM_EVENT']).optional(),
  marketIdHex: z.string().optional(),
  onchainMarketId: z.number().nullable().optional(),
  marketPda: z.string().nullable().optional(),
  yesMint: z.string().nullable().optional(),
  noMint: z.string().nullable().optional(),
  creatorAuthority: z.string().nullable().optional(),
  resolverTrust: ResolverTrustSchema,
  pythFeedId: z.string().nullable().optional(),
  targetPrice: z.number().nullable().optional(),
  expiryTs: z.string().nullable().optional(),
});

const DraftThesisBodySchema = z
  .object({
    entryMode: z.enum(['tweet', 'quick']).optional(),
    rawText: z.string().trim().min(3).max(800).optional(),
    topic: z.string().trim().min(1).max(120).optional(),
    stance: z.enum(['doom', 'bloom']).optional(),
    userAddress: PubkeySchema.optional(),
    isPublic: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.rawText || d.topic), 'Provide rawText (tweet) or topic');

const PrepareTradeBodySchema = z
  .object({
    thesisId: z.string().uuid().optional(),
    action: z.enum(['ORIGINAL', 'APE', 'FADE']).optional().default('ORIGINAL'),
    userAddress: PubkeySchema,
    amountUsd: z.number().finite().min(PROTOCOL_MIN_BET_USD).max(PROTOCOL_MAX_BET_USD),
    entryMode: z.enum(['tweet', 'quick']).optional(),
    topic: z.string().trim().min(1).max(120).optional(),
    stance: z.enum(['doom', 'bloom']).optional(),
    rawText: z.string().trim().max(600).optional(),
    legs: z.array(LegBlueprintSchema).min(1).max(4).optional(),
    slippageBps: z.number().int().min(10).max(2_500).optional(),
  })
  .refine(
    (d) => Boolean(d.thesisId || (d.legs && d.legs.length > 0) || d.topic || d.rawText),
    'Provide thesisId, legs, topic, or rawText',
  );

const ExecuteTradeBodySchema = PrepareTradeBodySchema.and(
  z.object({
    entryMode: z.enum(['tweet', 'quick']).optional().default('quick'),
    isPublic: z.boolean().optional(),
    counterTake: z.string().nullable().optional(),
  }),
);

function jsonError(c: Context, err: unknown) {
  if (err instanceof HttpError) {
    return c.json({ error: err.message }, err.status as ContentfulStatusCode);
  }
  return c.json(
    { error: err instanceof Error ? err.message : String(err) },
    500,
  );
}

function hasExpiredBlueprintLeg(legs: ThesisLegBlueprint[]): boolean {
  const minSafeMs = Date.now() + 10 * 60 * 1000;
  return legs.some((leg) => {
    if (!leg.expiryTs) return false;
    const ms = Date.parse(leg.expiryTs);
    return Number.isFinite(ms) && ms <= minSafeMs;
  });
}

app.get('/health', async (c) => {
  try {
    const devnet = await warden.getDevnetHealth();
    return c.json({
      ok: true,
      service: 'doblo-agents',
      cluster: devnet.cluster,
      slot: devnet.slot,
      pmAmmProgramId: devnet.pmAmmProgramId || null,
      usdcMint: devnet.usdcMint || null,
      wardenPubkey: devnet.wardenPubkey || null,
      wardenSolBalance: devnet.wardenSolBalance,
      wardenUsdcBalance: devnet.wardenUsdcBalance,
      activeDevnetMarketsCount: devnet.activeDevnetMarketsCount,
      altAddress: devnet.altAddress,
      resolverPolicy: warden.getResolverPolicyConfig(),
      oracles: {
        priceOracleMode: getPriceOracleMode(),
        feeds: {
          pmAmmDevnet: true,
          polymarketGamma: true,
          kalshiPublic: true,
          jupiterPredict: isJupiterPredictConfigured(),
          pythHermesAuthenticated: isPythHermesKeyConfigured(),
          spotFallback: true,
        },
      },
      agents: {
        scout: AGENT_DISPLAY_NAMES.scout,
        critic: AGENT_DISPLAY_NAMES.critic,
        trader: AGENT_DISPLAY_NAMES.trader,
        warden: AGENT_DISPLAY_NAMES.warden,
      },
    });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.get('/api/topics', async (c) => {
  try {
    const forceRefresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
    const feed = await warden.topicCatalog.getTopics(forceRefresh);
    c.header('Cache-Control', 'no-store');
    return c.json(feed);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/topics/refresh', async (c) => {
  try {
    const feed = await warden.topicCatalog.refreshTopics();
    c.header('Cache-Control', 'no-store');
    return c.json(feed);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.get('/api/topics/index', (c) => {
  try {
    const topic = c.req.query('topic')?.trim();
    const idx = warden.topicIndex;
    c.header('Cache-Control', 'no-store');
    if (topic) {
      const entry = idx.getEntry(topic);
      if (!entry) return c.json({ error: `Topic "${topic}" is not indexed yet.` }, 404);
      return c.json({
        topic: entry.topic,
        category: entry.category,
        summary: entry.summary,
        curated: entry.curated,
        marketsBuiltAt: entry.marketsBuiltAt,
        markets: idx.getLiveMarkets(topic),
        theses: {
          bloom: idx.getReadyThesis(topic, 'bloom'),
          doom: idx.getReadyThesis(topic, 'doom'),
        },
      });
    }
    return c.json({
      status: idx.getStatus(),
      topics: idx.listEntries().map((e) => ({
        topic: e.topic,
        category: e.category,
        curated: e.curated,
        marketCount: e.markets.length,
        liveDevnetPools: e.markets.filter((m) => Boolean(m.marketPda)).length,
        marketsBuiltAt: e.marketsBuiltAt,
        bloomReady: Boolean(idx.getReadyThesis(e.topic, 'bloom')),
        doomReady: Boolean(idx.getReadyThesis(e.topic, 'doom')),
      })),
    });
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/topics/index/refresh', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z.object({ forceTheses: z.boolean().optional() }).safeParse(raw);
    void warden.topicIndex
      .refresh({ forceTheses: parsed.success ? parsed.data.forceTheses : false })
      .catch((err) => console.warn('[topic-index] manual refresh error:', err));
    return c.json({ ok: true, status: warden.topicIndex.getStatus() }, 202);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.get('/api/markets', async (c) => {
  try {
    const force = c.req.query('refresh') === '1';
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 40)));
    const markets = await warden.getActiveDevnetMarkets(force);
    c.header('Cache-Control', 'no-store');
    return c.json({
      totalActive: markets.length,
      markets: markets.slice(0, limit).map((m) => ({
        marketPda: m.marketPda,
        onchainMarketId: m.onchainMarketId,
        marketIdHex: m.marketIdHex,
        question: m.question,
        yesPrice: m.yesPrice,
        noPrice: m.noPrice,
        lEff: m.lEff,
        creatorAuthority: m.creatorAuthority,
        resolverTrust: warden.evaluateAuthority(m.creatorAuthority).summary,
        expiryIso: m.expiryIso,
        secondsLeft: m.secondsLeft,
      })),
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.get('/api/resolvers', async (c) => {
  try {
    const force = c.req.query('refresh') === '1';
    const limit = Math.min(250, Math.max(1, Number(c.req.query('limit') ?? 120)));
    await warden.ensureResolverReputationLoaded(force);
    const policy = warden.getResolverPolicyConfig();
    c.header('Cache-Control', 'no-store');
    return c.json({
      policyMode: policy.policyMode,
      minTrustScore: policy.minTrustScore,
      wardenAuthority: warden.getWardenPubkey(),
      resolvers: warden.listResolverReputations(limit),
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/auth/challenge', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z.object({ userAddress: PubkeySchema }).safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid wallet address' }, 400);
    }
    return c.json(createAuthChallenge(parsed.data.userAddress));
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/auth/verify', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        userAddress: PubkeySchema,
        message: z.string().min(10).max(2000),
        signature: z.string().min(32).max(512),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid auth payload' }, 400);
    }
    return c.json(verifyAuthChallenge(parsed.data));
  } catch (err) {
    return jsonError(c, err);
  }
});

app.get('/api/wallet/account', async (c) => {
  try {
    const wallet = c.req.query('wallet')?.trim();
    const parsed = PubkeySchema.safeParse(wallet);
    if (!parsed.success) {
      return c.json({ error: 'Provide valid wallet query parameter' }, 400);
    }
    const overview = await getWalletAccountOverview(warden, parsed.data);
    c.header('Cache-Control', 'no-store');
    return c.json(overview);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/wallet/deposit/prepare', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        userAddress: PubkeySchema,
        amountUsd: z.number().finite().min(1).max(10_000),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid deposit payload' }, 400);
    }
    const prepared = await prepareWalletDepositTx({ warden, ...parsed.data });
    return c.json(prepared);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/wallet/deposit/confirm', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        userAddress: PubkeySchema,
        signature: z.string().trim().min(32),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid deposit confirm payload' }, 400);
    }
    const confirmed = await confirmWalletDepositTx({ warden, ...parsed.data });
    return c.json({ ok: true, ...confirmed });
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/wallet/withdraw', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        userAddress: PubkeySchema,
        amountUsd: z.number().finite().min(0.5).max(10_000),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid withdrawal payload' }, 400);
    }
    requireAuthenticatedWallet(c.req.header('authorization'), parsed.data.userAddress);
    const res = await withdrawFromWallet({ warden, ...parsed.data });
    return c.json({ ok: true, ...res });
  } catch (err) {
    return jsonError(c, err);
  }
});

const FAUCET_COOLDOWN_MS = 60_000;
const faucetCooldownByWallet = new Map<string, number>();

app.post('/api/faucet', async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({ wallet: PubkeySchema.optional(), userAddress: PubkeySchema.optional() })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid wallet address' }, 400);
    }
    const wallet = parsed.data.wallet ?? parsed.data.userAddress;
    if (!wallet) {
      return c.json({ error: 'Provide wallet address' }, 400);
    }

    const lastDripAt = faucetCooldownByWallet.get(wallet) ?? 0;
    const elapsedMs = Date.now() - lastDripAt;
    if (elapsedMs < FAUCET_COOLDOWN_MS) {
      const waitSecs = Math.ceil((FAUCET_COOLDOWN_MS - elapsedMs) / 1000);
      return c.json(
        { error: `Faucet cooldown active for this wallet. Try again in ${waitSecs}s.` },
        429,
      );
    }

    const result = await creditFaucetToWallet({
      warden,
      userAddress: wallet,
      targetUsdc: 25,
    });

    if (!result.alreadyFunded) {
      faucetCooldownByWallet.set(wallet, Date.now());
    }

    return c.json({
      ok: true,
      wallet,
      amount: result.amount,
      solAmount: 0,
      alreadyFunded: result.alreadyFunded,
      signature: result.signature,
      account: result.account,
    });
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/theses/draft', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = DraftThesisBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid draft payload' }, 400);
    }

    const data = parsed.data;
    const entryMode = data.entryMode ?? (data.rawText ? 'tweet' : 'quick');
    const result = await runDraftPipeline({
      warden,
      entryMode,
      rawText: data.rawText,
      topic: data.topic,
      stance: data.stance,
      userAddress: data.userAddress ?? warden.getWardenPubkey(),
      isPublic: data.isPublic ?? true,
      persistOpenThesis: true,
    });

    return c.json({
      thesis: result.thesis,
      causalNarrative: result.causalNarrative,
      counterTake: result.counterTake,
      verdict: result.verdict,
      summary: result.summary,
      legs: result.legs,
      fromCache: Boolean(result.fromCache),
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.get('/api/theses/prompts', async (c) => {
  try {
    const refresh =
      c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
    const rawCount = Number(c.req.query('count'));
    const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.round(rawCount) : undefined;
    const res = await getDailyThesisPrompts({ force: refresh, count });
    return c.json(res);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/theses/prompts/refresh', async (c) => {
  try {
    const res = await getDailyThesisPrompts({ force: true });
    return c.json(res);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/theses/seed', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        count: z.number().int().min(1).max(8).optional(),
        force: z.boolean().optional(),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid seed payload' }, 400);
    }

    const res = await warden.seedDailyTheses(parsed.data);
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/trades/prepare', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = PrepareTradeBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid prepare payload' }, 400);
    }

    const input = parsed.data;
    let thesisId = input.thesisId;
    let topic = input.topic ?? 'Conviction Basket';
    let stance: 'doom' | 'bloom' = input.stance ?? 'bloom';
    let legs: ThesisLegBlueprint[] = input.legs ?? [];
    let counterTake = '';

    if (thesisId) {
      const existing = await getThesisById(thesisId);
      if (!existing) {
        return c.json({ error: `Thesis ${thesisId} not found.` }, 404);
      }
      topic = existing.topic;
      stance = existing.stance;
      counterTake = existing.counter_take ?? '';
      if (legs.length === 0 && existing.legs_blueprint && existing.legs_blueprint.length > 0) {
        if (
          existing.status === 'open' &&
          !existing.trade_tx_sig &&
          hasExpiredBlueprintLeg(existing.legs_blueprint)
        ) {
          const refreshed = await runDraftPipeline({
            warden,
            entryMode: existing.entry_mode ?? 'tweet',
            rawText: existing.raw_text ?? undefined,
            topic: existing.topic,
            stance: existing.stance,
            userAddress: existing.user_address,
            isPublic: existing.is_public ?? true,
            persistOpenThesis: false,
          });
          legs = refreshed.legs;
          counterTake = refreshed.counterTake;
          await updateThesis(existing.id, {
            legs_blueprint: refreshed.legs,
            counter_take: refreshed.counterTake,
          }).catch(() => undefined);
        } else {
          legs = existing.legs_blueprint;
        }
      }
    }

    if (legs.length === 0) {
      const drafted = await runDraftPipeline({
        warden,
        entryMode: input.entryMode ?? (input.rawText ? 'tweet' : 'quick'),
        rawText: input.rawText,
        topic: input.topic,
        stance: input.stance,
        userAddress: input.userAddress,
        isPublic: false,
        persistOpenThesis: true,
      });
      thesisId = drafted.thesis!.id;
      topic = drafted.topic;
      stance = drafted.stance;
      legs = drafted.legs;
      counterTake = drafted.counterTake;
    }

    const prepared = await prepareMultiLegTradeTx({
      warden,
      thesisId: thesisId ?? randomUUID(),
      topic,
      stance,
      action: input.action,
      userAddress: input.userAddress,
      amountUsd: input.amountUsd,
      legs,
      counterTake,
      slippageBps: input.slippageBps,
    });

    return c.json(prepared);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/trades/execute', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = ExecuteTradeBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid execute payload' }, 400);
    }

    const input = parsed.data;
    requireAuthenticatedWallet(c.req.header('authorization'), input.userAddress);

    let thesisId = input.thesisId;
    let topic = input.topic ?? 'Conviction Basket';
    let stance: 'doom' | 'bloom' = input.stance ?? 'bloom';
    let legs: ThesisLegBlueprint[] = input.legs ?? [];
    let counterTake = input.counterTake ?? '';

    if (thesisId) {
      const existing = await getThesisById(thesisId);
      if (!existing) {
        return c.json({ error: `Thesis ${thesisId} not found.` }, 404);
      }
      topic = existing.topic;
      stance = existing.stance;
      counterTake = existing.counter_take ?? counterTake;
      if (legs.length === 0 && existing.legs_blueprint && existing.legs_blueprint.length > 0) {
        if (
          existing.status === 'open' &&
          !existing.trade_tx_sig &&
          hasExpiredBlueprintLeg(existing.legs_blueprint)
        ) {
          const refreshed = await runDraftPipeline({
            warden,
            entryMode: existing.entry_mode ?? 'tweet',
            rawText: existing.raw_text ?? undefined,
            topic: existing.topic,
            stance: existing.stance,
            userAddress: existing.user_address,
            isPublic: existing.is_public ?? true,
            persistOpenThesis: false,
          });
          legs = refreshed.legs;
          counterTake = refreshed.counterTake;
          await updateThesis(existing.id, {
            legs_blueprint: refreshed.legs,
            counter_take: refreshed.counterTake,
          }).catch(() => undefined);
        } else {
          legs = existing.legs_blueprint;
        }
      }
    }

    if (legs.length === 0) {
      const drafted = await runDraftPipeline({
        warden,
        entryMode: input.entryMode ?? (input.rawText ? 'tweet' : 'quick'),
        rawText: input.rawText,
        topic: input.topic,
        stance: input.stance,
        userAddress: input.userAddress,
        isPublic: false,
        persistOpenThesis: true,
      });
      thesisId = drafted.thesis!.id;
      topic = drafted.topic;
      stance = drafted.stance;
      legs = drafted.legs;
      counterTake = drafted.counterTake;
    }

    const executed = await executeDepositTrade({
      warden,
      thesisId,
      action: input.action,
      userAddress: input.userAddress,
      amountUsd: input.amountUsd,
      entryMode: input.entryMode ?? (input.rawText ? 'tweet' : 'quick'),
      topic,
      stance,
      rawText: input.rawText ?? null,
      isPublic: input.isPublic,
      counterTake,
      legs,
      slippageBps: input.slippageBps,
    });
    return c.json(executed);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/positions/sell', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        positionId: z.string().uuid(),
        userAddress: PubkeySchema,
        sellBps: z.number().int().min(100).max(10_000).optional(),
        slippageBps: z.number().int().min(10).max(2_500).optional(),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid sell payload' }, 400);
    }
    requireAuthenticatedWallet(c.req.header('authorization'), parsed.data.userAddress);
    const res = await executeSellPosition({ warden, ...parsed.data });
    return c.json(res);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/positions/claim', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        positionId: z.string().uuid(),
        userAddress: PubkeySchema,
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid claim payload' }, 400);
    }
    requireAuthenticatedWallet(c.req.header('authorization'), parsed.data.userAddress);
    const res = await warden.claimAndCreditSinglePosition(parsed.data);
    return c.json(res);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.get('/api/oracles/status', async (c) => {
  try {
    const status = await warden.getOracleStatus();
    c.header('Cache-Control', 'no-store');
    return c.json(status);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

const StanPoolCandidateSchema = z.object({
  marketIdHex: z.string().min(1),
  marketPda: z.string().nullable(),
  onchainMarketId: z.number().nullable(),
  conditionId: z.string().min(1),
  question: z.string().min(1),
  sourceType: z.enum(['MIRRORED', 'CUSTOM_PYTH', 'CUSTOM_EVENT']),
  yesPrice: z.number(),
  lEff: z.number(),
  poolValueUsdc: z.number(),
  allocatedUsdc: z.number(),
  estimatedNewShares: z.number(),
  estimatedPoolSharePct: z.number(),
  estDailyLvrUsdc: z.number(),
  expiryTs: z.string(),
  needsCreate: z.boolean(),
  creatorAuthority: z.string().nullable(),
});

app.get('/api/stan', async (c) => {
  try {
    const wallet = c.req.query('wallet')?.trim();
    const topic = c.req.query('topic')?.trim();
    if (wallet) {
      const check = PubkeySchema.safeParse(wallet);
      if (!check.success) return c.json({ error: 'Invalid wallet address' }, 400);
    }
    const overview = await getStanOverview({
      warden,
      walletAddress: wallet || undefined,
      topic: topic || undefined,
    });
    c.header('Cache-Control', 'no-store');
    return c.json(overview);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

app.post('/api/stan/preview', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        topic: z.string().trim().min(1).max(120),
        amountUsd: z.number().finite().min(PROTOCOL_MIN_STAN_USD).max(PROTOCOL_MAX_STAN_USD).default(10),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid preview payload' }, 400);
    }
    const preview = await previewStanTopic({
      warden,
      topic: parsed.data.topic,
      amountUsd: parsed.data.amountUsd,
    });
    return c.json(preview);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

app.post('/api/stan/deposit', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        topic: z.string().trim().min(1).max(120),
        userAddress: PubkeySchema,
        amountUsd: z.number().finite().min(PROTOCOL_MIN_STAN_USD).max(PROTOCOL_MAX_STAN_USD),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid Stan deposit payload' }, 400);
    }
    requireAuthenticatedWallet(c.req.header('authorization'), parsed.data.userAddress);
    const result = await executeStanDepositFromBalance({
      warden,
      ...parsed.data,
    });
    return c.json({ ok: true, ...result });
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/stan/claim/prepare', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        topic: z.string().trim().min(1).max(120),
        userAddress: PubkeySchema,
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid Stan claim payload' }, 400);
    }
    const prepared = await prepareStanClaim(parsed.data);
    return c.json(prepared);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/stan/claim/confirm', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        topic: z.string().trim().min(1).max(120),
        userAddress: PubkeySchema,
        positionIds: z.array(z.string().uuid()).default([]),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid Stan claim confirm payload' }, 400);
    }
    requireAuthenticatedWallet(c.req.header('authorization'), parsed.data.userAddress);
    const confirmed = await confirmStanClaim({ warden, ...parsed.data });
    return c.json({ ok: true, ...confirmed });
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/stan/exit/prepare', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        topic: z.string().trim().min(1).max(120),
        userAddress: PubkeySchema,
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid Stan exit payload' }, 400);
    }
    const prepared = await prepareStanExitTx({ warden, ...parsed.data });
    return c.json(prepared);
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/stan/exit/confirm', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        userAddress: PubkeySchema,
        topic: z.string().trim().min(1).max(120),
        positionIds: z.array(z.string().uuid()).default([]),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid Stan exit confirm payload' }, 400);
    }
    requireAuthenticatedWallet(c.req.header('authorization'), parsed.data.userAddress);
    const confirmed = await confirmStanExit({ warden, ...parsed.data });
    return c.json({ ok: true, ...confirmed });
  } catch (err) {
    return jsonError(c, err);
  }
});

app.post('/api/stan/rotate', async (c) => {
  try {
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        topic: z.string().trim().min(1).max(120).optional(),
        userAddress: PubkeySchema.optional(),
        forceAll: z.boolean().optional(),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid rotate payload' }, 400);
    }
    const res = await rotateStaleStanPositions({
      warden,
      topic: parsed.data.topic,
      walletAddress: parsed.data.userAddress,
      forceAll: parsed.data.forceAll,
    });
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

app.post('/api/markets/auto-settle', async (c) => {
  try {
    const result = await warden.autoSettleExpiredMarkets();
    return c.json({ ok: true, ...result });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/markets/:id/settle', async (c) => {
  try {
    const marketKey = c.req.param('id');
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z
      .object({
        side: z.enum(['yes', 'no']).optional().default('yes'),
      })
      .safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid settle payload' }, 400);
    }

    const res = await warden.settleMarket({
      marketKey,
      side: parsed.data.side,
    });
    return c.json({ ok: true, ...res });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.includes('only allows resolveMarket') || msg.includes('authority is') ? 400 : 500;
    return c.json({ error: msg }, status);
  }
});

const port = Number(process.env.PORT ?? 3001);

async function start() {
  await warden.startBackgroundLoops();
  const server = serve(
    {
      fetch: app.fetch,
      port,
    },
    (info) => {
      console.log(`Doblo Solana agents server listening on http://localhost:${info.port}`);
    },
  );

  const shutdown = () => {
    warden.stopBackgroundLoops();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch((err) => {
  console.error('Failed to start Doblo agents server:', err);
  process.exit(1);
});
