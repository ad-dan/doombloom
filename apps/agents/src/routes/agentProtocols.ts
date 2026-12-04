import {
  AGENT_DISPLAY_NAMES,
  AGENT_ROLES,
  SEPOLIA_ADDRESSES,
  SEPOLIA_CHAIN_ID,
  agentSubname,
  doomBloomMarketSimAbi,
  type AgentRole,
  type ThesisStance,
  type X402ThesisResponse,
} from '@doomorbloom/shared';
import { Hono, type Context } from 'hono';
import { formatUnits, getAddress } from 'viem';
import { runCritic } from '../agents/critic.js';
import { runScout } from '../agents/scout.js';
import type { WardenService } from '../agents/warden.js';
import { buildAgentCardJson } from '../lib/erc8004.js';
import { searchPolymarketMarkets } from '../lib/polymarket.js';
import {
  X402ReceiptConflictError,
  appendAgentLog,
  getPositionsByThesisId,
  getRecentAgentLogs,
  getThesisById,
  insertX402Receipt,
} from '../lib/supabase.js';
import {
  X402VerificationError,
  X402_NETWORK,
  buildX402Challenge,
  encodeX402HeaderJson,
  parseX402PaymentHeader,
  verifyX402SepoliaPayment,
  withX402TxLock,
} from '../lib/x402.js';

function resolvePublicBaseUrl(c: Context): string {
  const envUrl = process.env.RAILWAY_PUBLIC_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');

  const fwdHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
  const host = fwdHost || c.req.header('host')?.trim();
  if (host) {
    const fwdProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = fwdProto || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
    return `${proto}://${host}`;
  }

  return new URL(c.req.url).origin;
}

function parseAgentRole(raw: string): AgentRole | null {
  return (AGENT_ROLES as readonly string[]).includes(raw) ? (raw as AgentRole) : null;
}

function buildCardForRole(role: AgentRole, baseUrl: string, warden: WardenService) {
  return buildAgentCardJson({
    role,
    displayName: AGENT_DISPLAY_NAMES[role],
    subname: agentSubname(role),
    baseUrl,
    agentId: SEPOLIA_ADDRESSES.erc8004.agentIds[role],
    bloxchainAccount: warden.bloxchainAccount,
  });
}

function parseStance(raw: string | undefined): ThesisStance | null {
  const normalized = (raw?.trim().toLowerCase() || 'doom');
  if (normalized === 'doom' || normalized === 'bloom') return normalized;
  return null;
}

export function registerAgentProtocolRoutes(app: Hono, warden: WardenService): void {
  // 1. Canonical ERC-8004 agentURI metadata JSON: GET /agents/:role.json
  app.get('/agents/:file', (c) => {
    const file = c.req.param('file');
    if (!file.endsWith('.json')) {
      return c.json({ error: 'Not found' }, 404);
    }
    const role = parseAgentRole(file.slice(0, -5));
    if (!role) {
      return c.json({ error: `Unknown agent role: ${file}` }, 404);
    }

    const card = buildCardForRole(role, resolvePublicBaseUrl(c), warden);
    c.header('Cache-Control', 'public, max-age=60');
    return c.json(card);
  });

  // 2. Sepolia-native HTTP 402 (x402) thesis intelligence paywall: GET /api/x402/thesis
  app.get('/api/x402/thesis', async (c) => {
    const topic = (c.req.query('topic')?.trim() || 'Trump').slice(0, 120);
    const stance = parseStance(c.req.query('stance'));
    if (!stance) {
      return c.json({ error: 'Invalid stance; expected "doom" or "bloom"' }, 400);
    }

    const baseUrl = resolvePublicBaseUrl(c);
    const resource = `${baseUrl}/api/x402/thesis?topic=${encodeURIComponent(topic)}&stance=${stance}`;
    const challenge = buildX402Challenge({
      payTo: warden.bloxchainAccount,
      resource,
      topic,
      stance,
    });

    const respond402 = (error: string, code: string) => {
      c.header(
        'X-PAYMENT-REQUIRED',
        encodeX402HeaderJson({ x402Version: 1, accepts: [challenge] }),
      );
      return c.json(
        {
          x402Version: 1,
          code,
          error,
          accepts: [challenge],
          payment: challenge,
          instructions: {
            token: 'Sepolia USDC',
            symbol: 'USDC',
            decimals: 6,
            amountHuman: formatUnits(BigInt(challenge.maxAmountRequired), 6),
            amountRaw: challenge.maxAmountRequired,
            headerName: 'X-PAYMENT',
            headerFormat: 'base64(JSON.stringify({ txHash, chainId: 11155111, payer }))',
          },
        },
        402,
      );
    };

    const rawPaymentHeader =
      c.req.header('x-payment') ?? c.req.header('payment-signature') ?? '';
    if (!rawPaymentHeader.trim()) {
      return respond402(
        `Payment Required: send ${formatUnits(BigInt(challenge.maxAmountRequired), 6)} Sepolia USDC to ${challenge.payTo} and retry with X-PAYMENT header.`,
        'PAYMENT_REQUIRED',
      );
    }

    let parsedHeader;
    try {
      parsedHeader = parseX402PaymentHeader(rawPaymentHeader);
    } catch (err) {
      if (err instanceof X402VerificationError) {
        return respond402(err.message, err.code);
      }
      throw err;
    }

    try {
      return await withX402TxLock(parsedHeader.txHash, async () => {
        const verified = await verifyX402SepoliaPayment({
          publicClient: warden.publicClient,
          payment: parsedHeader,
          expectedPayTo: warden.bloxchainAccount,
        });

        const catalogMarkets = await warden.topicCatalog.ensureMarketsLoaded().catch(() => []);
        const scoutResult = await runScout({
          thesisId: null,
          topic,
          stance,
          catalogMarkets,
        });
        const criticResult = await runCritic({
          thesisId: null,
          topic,
          stance,
          causalThesis: scoutResult.causalNarrative,
          candidatePicks: scoutResult.picks,
          markets: scoutResult.markets,
        });

        await insertX402Receipt({
          tx_hash: verified.txHash,
          payer_address: verified.payer,
          amount_raw: verified.amountRaw.toString(),
          topic,
          stance,
        });

        await appendAgentLog({
          thesisId: null,
          agentRole: 'scout',
          eventType: 'x402_paid',
          message: `Bloomer verified x402 payment (${formatUnits(
            verified.amountRaw,
            6,
          )} USDC) from ${verified.payer} for "${topic}" (${stance.toUpperCase()}).`,
          txHash: verified.txHash,
          metadata: {
            payer: verified.payer,
            payTo: verified.payTo,
            amountRaw: verified.amountRaw.toString(),
            topic,
            stance,
            verdict: criticResult.verdict,
            marketCount: criticResult.approvedPicks.length,
          },
        });

        c.header(
          'X-PAYMENT-RESPONSE',
          encodeX402HeaderJson({
            success: true,
            txHash: verified.txHash,
            network: X402_NETWORK,
            payer: verified.payer,
          }),
        );

        const body: X402ThesisResponse = {
          ok: true,
          topic,
          stance,
          agent: {
            scout: agentSubname('scout'),
            critic: agentSubname('critic'),
          },
          payment: {
            txHash: verified.txHash,
            payer: verified.payer,
            payTo: verified.payTo,
            asset: verified.asset,
            amountRaw: verified.amountRaw.toString(),
            amountUsdc: formatUnits(verified.amountRaw, 6),
            network: X402_NETWORK,
          },
          audit: criticResult,
          markets: criticResult.approvedPicks,
          candidateCount: scoutResult.markets.length,
          usedFallbackMarkets: scoutResult.usedFallbackMarkets,
          usedFallbackLlm: scoutResult.usedFallbackLlm,
        };

        return c.json(body, 200);
      });
    } catch (err) {
      if (err instanceof X402VerificationError) {
        return respond402(err.message, err.code);
      }
      if (err instanceof X402ReceiptConflictError) {
        return respond402(err.message, 'ALREADY_REDEEMED');
      }
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 500);
    }
  });

  // 3. Lightweight A2A JSON endpoint: POST /a2a/:role
  app.post('/a2a/:role', async (c) => {
    const role = parseAgentRole(c.req.param('role'));
    if (!role) {
      return c.json({ error: `Unknown agent role: ${c.req.param('role')}` }, 404);
    }

    const baseUrl = resolvePublicBaseUrl(c);
    const rawBody = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const isJsonRpc = rawBody.jsonrpc === '2.0';
    const rpcId = rawBody.id ?? null;
    const method = typeof rawBody.method === 'string' ? rawBody.method : undefined;
    const params =
      rawBody.params && typeof rawBody.params === 'object'
        ? (rawBody.params as Record<string, unknown>)
        : rawBody;

    const action = typeof params.action === 'string' ? params.action : method ?? 'status';
    const wrap = (result: unknown, status: 200 | 400 | 404 = 200) =>
      c.json(isJsonRpc ? { jsonrpc: '2.0', id: rpcId, result } : result, status);

    const card = buildCardForRole(role, baseUrl, warden);
    if (action === 'agent/card' || action === 'card') {
      return wrap({ ok: true, role, subname: agentSubname(role), card });
    }

    if (role === 'scout') {
      const topic = typeof params.topic === 'string' ? params.topic.trim() : '';
      const stance = parseStance(typeof params.stance === 'string' ? params.stance : undefined) ?? 'doom';
      const x402Challenge = buildX402Challenge({
        payTo: warden.bloxchainAccount,
        resource: `${baseUrl}/api/x402/thesis?topic=${encodeURIComponent(topic || 'Trump')}&stance=${stance}`,
        topic: topic || 'Trump',
        stance,
      });

      if (topic && (action === 'scan' || action === 'tasks/send' || action === 'message/send')) {
        const { markets, usedFallback } = await searchPolymarketMarkets(topic, {
          minLiquidity: 500,
          limit: 5,
          catalogMarkets: warden.topicCatalog.getCachedMarkets(),
        });
        return wrap({
          ok: true,
          role,
          subname: agentSubname(role),
          topic,
          stance,
          previewCount: markets.length,
          usedFallback,
          marketPreviews: markets.map((m) => ({
            conditionId: m.conditionId,
            slug: m.slug,
            question: m.question,
            yesPrice: m.yesPrice,
            noPrice: m.noPrice,
            liquidity: m.liquidity,
          })),
          paidThesisEndpoint: `${baseUrl}/api/x402/thesis?topic=${encodeURIComponent(topic)}&stance=${stance}`,
          x402Challenge,
        });
      }

      return wrap({
        ok: true,
        role,
        subname: agentSubname(role),
        card,
        paidThesisEndpoint: `${baseUrl}/api/x402/thesis`,
        x402Challenge,
      });
    }

    if (role === 'critic') {
      const recentLogs = await getRecentAgentLogs(10);
      const criticLogs = recentLogs.filter((l) => l.agent_role === 'critic').slice(0, 5);
      return wrap({
        ok: true,
        role,
        subname: agentSubname(role),
        card,
        checks: ['inverse-phrasing-polarity', 'liquidity-depth', 'price-bounds', 'event-correlation'],
        recentAudits: criticLogs,
      });
    }

    if (role === 'trader') {
      return wrap({
        ok: true,
        role,
        subname: agentSubname(role),
        card,
        bloxchainAccount: warden.bloxchainAccount,
        traderSigner: warden.traderAddress,
        whitelistedTargets: {
          weth: SEPOLIA_ADDRESSES.tokens.weth,
          usdc: SEPOLIA_ADDRESSES.tokens.usdc,
          permit2DisabledProxy: SEPOLIA_ADDRESSES.uniswap.permit2DisabledProxy,
          universalRouter: SEPOLIA_ADDRESSES.uniswap.universalRouter,
          marketSim: SEPOLIA_ADDRESSES.contracts.marketSim,
        },
        uniswapHeaders: { 'x-permit2-disabled': 'true', 'X-Agent-Info': 'autonomous' },
      });
    }

    // warden
    const thesisId = typeof params.thesisId === 'string' ? params.thesisId.trim() : '';
    if (thesisId) {
      const thesis = await getThesisById(thesisId);
      if (!thesis) {
        return wrap({ ok: false, error: `Thesis not found: ${thesisId}` }, 404);
      }
      const positions = await getPositionsByThesisId(thesisId);
      return wrap({ ok: true, role, subname: agentSubname(role), thesis, positions });
    }

    const [blockNumber, reserveBalance, recentLogs] = await Promise.all([
      warden.publicClient.getBlockNumber(),
      warden.publicClient.readContract({
        address: getAddress(SEPOLIA_ADDRESSES.contracts.marketSim),
        abi: doomBloomMarketSimAbi,
        functionName: 'reserveBalance',
      }) as Promise<bigint>,
      getRecentAgentLogs(8),
    ]);

    return wrap({
      ok: true,
      role,
      subname: agentSubname(role),
      card,
      chainId: SEPOLIA_CHAIN_ID,
      blockNumber: blockNumber.toString(),
      bloxchainAccount: warden.bloxchainAccount,
      broadcaster: warden.wardenAddress,
      marketSimReserveUsdc: formatUnits(reserveBalance, 6),
      recentLogs,
    });
  });

  // 4. Lightweight MCP JSON-RPC endpoint matching ENSIP-26 agent-endpoint[mcp]
  app.post('/mcp/:role', async (c) => {
    const role = parseAgentRole(c.req.param('role'));
    if (!role) {
      return c.json({ error: `Unknown agent role: ${c.req.param('role')}` }, 404);
    }

    const baseUrl = resolvePublicBaseUrl(c);
    const body = (await c.req.json().catch(() => ({}))) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const id = body.id ?? null;

    if (body.method === 'initialize') {
      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: {
            name: `doomorbloom-${role}`,
            version: '1.0.0',
          },
        },
      });
    }

    const tools = [
      {
        name: 'get_agent_profile',
        description: `Returns ERC-8004 identity and ENSv2 endpoints for ${agentSubname(role)}.`,
        inputSchema: { type: 'object', properties: {} },
      },
      ...(role === 'scout'
        ? [
            {
              name: 'scan_polymarket_markets',
              description: 'Searches active Polymarket Gamma markets for a topic (free preview).',
              inputSchema: {
                type: 'object',
                properties: { topic: { type: 'string' } },
                required: ['topic'],
              },
            },
            {
              name: 'get_x402_pricing',
              description: 'Returns Sepolia USDC x402 payment details for /api/x402/thesis.',
              inputSchema: { type: 'object', properties: {} },
            },
          ]
        : []),
    ];

    if (body.method === 'tools/list') {
      return c.json({ jsonrpc: '2.0', id, result: { tools } });
    }

    if (body.method === 'tools/call') {
      const toolName = typeof body.params?.name === 'string' ? body.params.name : '';
      const args =
        body.params?.arguments && typeof body.params.arguments === 'object'
          ? (body.params.arguments as Record<string, unknown>)
          : {};

      let output: unknown;
      if (toolName === 'get_agent_profile') {
        output = buildCardForRole(role, baseUrl, warden);
      } else if (toolName === 'scan_polymarket_markets' && role === 'scout') {
        const topic = typeof args.topic === 'string' ? args.topic.trim() || 'Trump' : 'Trump';
        const { markets } = await searchPolymarketMarkets(topic, {
          minLiquidity: 500,
          limit: 5,
          catalogMarkets: warden.topicCatalog.getCachedMarkets(),
        });
        output = { topic, markets };
      } else if (toolName === 'get_x402_pricing' && role === 'scout') {
        output = buildX402Challenge({
          payTo: warden.bloxchainAccount,
          resource: `${baseUrl}/api/x402/thesis`,
          topic: 'Trump',
          stance: 'doom',
        });
      } else {
        return c.json(
          {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Unsupported MCP tool "${toolName}" for role ${role}` },
          },
          400,
        );
      }

      return c.json({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        },
      });
    }

    return c.json({
      jsonrpc: '2.0',
      id,
      result: {
        role,
        subname: agentSubname(role),
        tools: tools.map((t) => t.name),
      },
    });
  });
}
