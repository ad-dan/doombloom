import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { serve } from '@hono/node-server';
import {
  AGENT_ENS_LABELS,
  SEPOLIA_ADDRESSES,
  SEPOLIA_CHAIN_ID,
  doomBloomMarketSimAbi,
} from '@doomorbloom/shared';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { erc20Abi, formatEther, formatUnits, getAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import {
  ClosePositionError,
  WardenService,
  type DepositThesisPayload,
} from './agents/warden.js';
import {
  SessionAuthError,
  issueSiweNonce,
  requireSessionAddress,
  verifySiweAndIssueSession,
} from './lib/auth.js';
import { getPositionsByThesisId, getThesisById } from './lib/supabase.js';
import { registerAgentProtocolRoutes } from './routes/agentProtocols.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const SiweVerifySchema = z.object({
  message: z.string().min(10),
  signature: z.string().regex(/^0x[a-fA-F0-9]+$/),
  nonceToken: z.string().min(10),
});

const WalletBetSchema = z.object({
  userAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  topic: z.string().trim().min(2),
  stance: z.enum(['doom', 'bloom']),
  amountUsd: z.number().finite().positive(),
  async: z.boolean().optional(),
});

const LegacyDepositThesisSchema = z.object({
  depositTxHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  onchainThesisId: z.string().regex(/^0x[a-fA-F0-9]{64}$/).optional(),
  userAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional(),
  topic: z.string().min(1).optional(),
  stance: z.enum(['doom', 'bloom']).optional(),
  depositToken: z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional(),
  depositAmountRaw: z.string().regex(/^\d+$/).optional(),
  async: z.boolean().optional(),
});

const WalletDepositNotifySchema = z.object({
  depositTxHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  async: z.boolean().optional(),
});

const WalletLimitsSchema = z.object({
  userAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  minBetUsd: z.number().finite().positive().nullable(),
  maxBetUsd: z.number().finite().positive().nullable(),
});

const WalletWithdrawNotifySchema = z.object({
  userAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  withdrawTxHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
});

const SettlePositionSchema = z
  .object({
    winningOutcomeIsYes: z.boolean().optional(),
  })
  .optional();

const RogueTestSchema = z
  .object({
    thesisId: z.string().uuid().optional(),
  })
  .optional();

const app = new Hono();
app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Auth-Token', 'X-PAYMENT', 'PAYMENT-SIGNATURE'],
    exposeHeaders: ['X-PAYMENT-REQUIRED', 'X-PAYMENT-RESPONSE'],
  }),
);

const warden = new WardenService();
registerAgentProtocolRoutes(app, warden);

app.get('/health', async (c) => {
  try {
    const [blockNumber, ethBalance, wethBalance, usdcBalance, reserveBalance] = await Promise.all([
      warden.publicClient.getBlockNumber(),
      warden.publicClient.getBalance({ address: warden.bloxchainAccount }),
      warden.publicClient.readContract({
        address: getAddress(SEPOLIA_ADDRESSES.tokens.weth),
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [warden.bloxchainAccount],
      }) as Promise<bigint>,
      warden.publicClient.readContract({
        address: getAddress(SEPOLIA_ADDRESSES.tokens.usdc),
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [warden.bloxchainAccount],
      }) as Promise<bigint>,
      warden.publicClient.readContract({
        address: getAddress(SEPOLIA_ADDRESSES.contracts.marketSim),
        abi: doomBloomMarketSimAbi,
        functionName: 'reserveBalance',
      }) as Promise<bigint>,
    ]);

    return c.json({
      ok: true,
      service: 'doomorbloom-agents',
      chainId: SEPOLIA_CHAIN_ID,
      blockNumber: blockNumber.toString(),
      bloxchainAccount: warden.bloxchainAccount,
      balances: {
        eth: formatEther(ethBalance),
        weth: formatEther(wethBalance),
        usdc: formatUnits(usdcBalance, 6),
        marketSimReserveUsdc: formatUnits(reserveBalance, 6),
      },
      agents: {
        scout: `${AGENT_ENS_LABELS.scout}.${SEPOLIA_ADDRESSES.ensv2.domain}`,
        critic: `${AGENT_ENS_LABELS.critic}.${SEPOLIA_ADDRESSES.ensv2.domain}`,
        trader: `${AGENT_ENS_LABELS.trader}.${SEPOLIA_ADDRESSES.ensv2.domain}`,
        warden: `${AGENT_ENS_LABELS.warden}.${SEPOLIA_ADDRESSES.ensv2.domain}`,
      },
    });
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

// ==================== SIWE Session Auth ====================

app.get('/api/auth/nonce', (c) => {
  try {
    const address = c.req.query('address');
    const challenge = issueSiweNonce(address);
    c.header('Cache-Control', 'no-store');
    return c.json(challenge);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post('/api/auth/verify', async (c) => {
  try {
    const body = SiweVerifySchema.parse(await c.req.json());
    const session = await verifySiweAndIssueSession({
      publicClient: warden.publicClient,
      message: body.message,
      signature: body.signature as Hex,
      nonceToken: body.nonceToken,
    });
    return c.json(session);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      401,
    );
  }
});

// ==================== Wallet Endpoints ====================

app.get('/api/wallet/quote', async (c) => {
  try {
    const symbol = c.req.query('symbol')?.trim() || '';
    const amount = c.req.query('amount')?.trim() || '';
    if (!symbol || !amount) {
      return c.json({ error: 'Missing symbol or amount query parameter' }, 400);
    }
    const quote = await warden.quoteDepositInUsd(symbol, amount);
    c.header('Cache-Control', 'no-store');
    return c.json(quote);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.get('/api/wallet/:address', async (c) => {
  try {
    const address = c.req.param('address');
    const summary = await warden.getWalletSummary(address);
    c.header('Cache-Control', 'no-store');
    return c.json(summary);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post('/api/wallet/deposit', async (c) => {
  try {
    const body = WalletDepositNotifySchema.parse(await c.req.json());
    const payload = await warden.decodeWalletDepositTx(body.depositTxHash as Hex);

    if (body.async) {
      void warden.processWalletDeposit(payload).catch((err) => {
        console.error('Async processWalletDeposit failed:', err);
      });
      return c.json(
        {
          accepted: true,
          depositId: payload.depositId,
          depositTxHash: payload.depositTxHash,
        },
        202,
      );
    }

    const tx = await warden.processWalletDeposit(payload);
    return c.json({ ok: true, transaction: tx });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post('/api/wallet/limits', async (c) => {
  try {
    const body = WalletLimitsSchema.parse(await c.req.json());
    const authedUser = requireSessionAddress(c, body.userAddress);
    const updated = await warden.setUserBetLimits({
      userAddress: authedUser,
      minBetUsd: body.minBetUsd,
      maxBetUsd: body.maxBetUsd,
    });
    return c.json({ ok: true, account: updated });
  } catch (err) {
    if (err instanceof SessionAuthError) {
      return c.json({ error: err.message }, err.status);
    }
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post('/api/wallet/withdraw', async (c) => {
  try {
    const body = WalletWithdrawNotifySchema.parse(await c.req.json());
    const authedUser = requireSessionAddress(c, body.userAddress);
    const tx = await warden.recordWithdrawalTx(authedUser, body.withdrawTxHash as Hex);
    return c.json({ ok: true, transaction: tx });
  } catch (err) {
    if (err instanceof SessionAuthError) {
      return c.json({ error: err.message }, err.status);
    }
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

// ==================== Topics & Conviction Bets ====================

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

app.post('/api/theses', async (c) => {
  try {
    const raw = (await c.req.json()) as Record<string, unknown>;

    if (typeof raw?.amountUsd === 'number' && !raw?.depositTxHash) {
      const body = WalletBetSchema.parse(raw);
      const authedUser = requireSessionAddress(c, body.userAddress);
      const prepared = await warden.prepareWalletBet({
        userAddress: authedUser,
        topic: body.topic,
        stance: body.stance,
        amountUsd: body.amountUsd,
      });

      if (body.async) {
        void warden.executePreparedWalletBet(prepared).catch((err) => {
          console.error('Async executePreparedWalletBet failed:', err);
        });
        return c.json(
          {
            accepted: true,
            thesisId: prepared.thesis.id,
            onchainThesisId: prepared.thesis.onchain_thesis_id,
          },
          202,
        );
      }

      const result = await warden.executePreparedWalletBet(prepared);
      return c.json(result);
    }

    const body = LegacyDepositThesisSchema.parse(raw);
    let payload: DepositThesisPayload;
    if (
      body.onchainThesisId &&
      body.userAddress &&
      body.topic &&
      body.stance &&
      body.depositToken &&
      body.depositAmountRaw
    ) {
      payload = {
        onchainThesisId: body.onchainThesisId as Hex,
        userAddress: getAddress(body.userAddress) as Address,
        topic: body.topic,
        stance: body.stance,
        depositToken: getAddress(body.depositToken) as Address,
        depositAmountRaw: BigInt(body.depositAmountRaw),
        depositTxHash: body.depositTxHash as Hex,
      };
    } else {
      payload = await warden.decodeDepositTx(body.depositTxHash as Hex);
    }

    if (body.async) {
      void warden.processThesisDeposit(payload).catch((err) => {
        console.error('Async processThesisDeposit failed:', err);
      });
      return c.json(
        {
          accepted: true,
          onchainThesisId: payload.onchainThesisId,
          depositTxHash: payload.depositTxHash,
        },
        202,
      );
    }

    const result = await warden.processThesisDeposit(payload);
    return c.json(result);
  } catch (err) {
    if (err instanceof SessionAuthError) {
      return c.json({ error: err.message }, err.status);
    }
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.post('/api/theses/:id/refresh', async (c) => {
  try {
    const thesisId = c.req.param('id');
    const thesis = await getThesisById(thesisId);
    if (!thesis) {
      return c.json({ error: `Thesis not found: ${thesisId}` }, 404);
    }

    const { updated } = await warden.refreshOpenPositionsPrices(thesisId);
    const positions = await getPositionsByThesisId(thesisId);
    return c.json({ updated, thesis, positions });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/theses/:id/close', async (c) => {
  try {
    const thesisId = c.req.param('id');
    const authedUser = requireSessionAddress(c);
    const result = await warden.closeThesisPositions({
      thesisId,
      userAddress: authedUser,
    });
    return c.json(result);
  } catch (err) {
    if (err instanceof SessionAuthError) {
      return c.json({ error: err.message }, err.status);
    }
    if (err instanceof ClosePositionError) {
      return c.json({ error: err.message }, err.status);
    }
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
  }
});

app.post('/api/positions/:id/settle', async (c) => {
  try {
    const positionId = c.req.param('id');
    const rawBody = await c.req.json().catch(() => undefined);
    const body = SettlePositionSchema.parse(rawBody);
    const result = await warden.settlePositionById(positionId, body?.winningOutcomeIsYes);
    return c.json(result);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post('/api/demo/rogue-test', async (c) => {
  try {
    const rawBody = await c.req.json().catch(() => undefined);
    const body = RogueTestSchema.parse(rawBody);
    const result = await warden.runRogueActionDemo(body?.thesisId);
    return c.json({
      rejected: true,
      ...result,
      etherscanUrl: `https://sepolia.etherscan.io/tx/${result.txHash}`,
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      500,
    );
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
      console.log(`DoomOrBloom agents server listening on http://localhost:${info.port}`);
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
  console.error('Failed to start DoomOrBloom agents server:', err);
  process.exit(1);
});
