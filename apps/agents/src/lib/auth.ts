import { createHmac, timingSafeEqual } from 'node:crypto';
import { SEPOLIA_CHAIN_ID } from '@doomorbloom/shared';
import type { Context } from 'hono';
import { getAddress, type Address, type Hex, type PublicClient } from 'viem';
import {
  generateSiweNonce,
  parseSiweMessage,
  validateSiweMessage,
} from 'viem/siwe';

const NONCE_TTL_MS = 10 * 60_000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60_000;

const consumedNonces = new Set<string>();

function getAuthSecret(): Buffer {
  const explicit = process.env.AUTH_SECRET?.trim();
  if (explicit) {
    return createHmac('sha256', 'doomorbloom-explicit-secret').update(explicit).digest();
  }
  const wardenPk = process.env.WARDEN_PRIVATE_KEY?.trim();
  if (!wardenPk) {
    throw new Error('Missing AUTH_SECRET or WARDEN_PRIVATE_KEY for session signing');
  }
  return createHmac('sha256', 'doomorbloom-siwe-secret-v1').update(wardenPk).digest();
}

function signPayload<T extends object>(payload: T): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getAuthSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySignedPayload<T>(token: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = createHmac('sha256', getAuthSecret()).update(body).digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }

  if (providedSig.length !== expectedSig.length) return null;
  if (!timingSafeEqual(providedSig, expectedSig)) return null;

  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

interface NonceTokenPayload {
  kind: 'siwe_nonce';
  nonce: string;
  address: string;
  exp: number;
}

interface SessionTokenPayload {
  kind: 'siwe_session';
  sub: string;
  iat: number;
  exp: number;
}

export function issueSiweNonce(addressRaw?: string): {
  nonce: string;
  nonceToken: string;
  expiresAt: string;
} {
  const nonce = generateSiweNonce();
  const address = addressRaw ? getAddress(addressRaw).toLowerCase() : '';
  const exp = Date.now() + NONCE_TTL_MS;
  const nonceToken = signPayload<NonceTokenPayload>({
    kind: 'siwe_nonce',
    nonce,
    address,
    exp,
  });

  return {
    nonce,
    nonceToken,
    expiresAt: new Date(exp).toISOString(),
  };
}

export async function verifySiweAndIssueSession(params: {
  publicClient: PublicClient;
  message: string;
  signature: Hex;
  nonceToken: string;
}): Promise<{
  token: string;
  address: Address;
  expiresAt: string;
}> {
  const noncePayload = verifySignedPayload<NonceTokenPayload>(params.nonceToken);
  if (
    !noncePayload ||
    noncePayload.kind !== 'siwe_nonce' ||
    !noncePayload.nonce ||
    Date.now() > noncePayload.exp
  ) {
    throw new Error('Invalid or expired SIWE nonce challenge. Request a new sign-in nonce.');
  }

  if (consumedNonces.has(noncePayload.nonce)) {
    throw new Error('SIWE nonce has already been used. Please sign in again.');
  }

  const parsed = parseSiweMessage(params.message);
  if (!parsed.address) {
    throw new Error('SIWE message missing address');
  }

  const normalizedAddress = getAddress(parsed.address);
  if (
    noncePayload.address &&
    normalizedAddress.toLowerCase() !== noncePayload.address.toLowerCase()
  ) {
    throw new Error('SIWE message address does not match requested wallet');
  }

  if (parsed.chainId !== SEPOLIA_CHAIN_ID) {
    throw new Error(`SIWE message must target Ethereum Sepolia (${SEPOLIA_CHAIN_ID})`);
  }

  const validFields = validateSiweMessage({
    message: parsed,
    address: normalizedAddress,
    nonce: noncePayload.nonce,
  });
  if (!validFields) {
    throw new Error('SIWE message failed field validation or expiration check');
  }

  const sigValid = await params.publicClient.verifySiweMessage({
    message: params.message,
    signature: params.signature,
    address: normalizedAddress,
    nonce: noncePayload.nonce,
  });
  if (!sigValid) {
    throw new Error('Invalid wallet signature for SIWE message');
  }

  if (consumedNonces.size > 5_000) {
    consumedNonces.clear();
  }
  consumedNonces.add(noncePayload.nonce);

  const iat = Date.now();
  const exp = iat + SESSION_TTL_MS;
  const token = signPayload<SessionTokenPayload>({
    kind: 'siwe_session',
    sub: normalizedAddress.toLowerCase(),
    iat,
    exp,
  });

  return {
    token,
    address: normalizedAddress,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifySessionToken(token: string | undefined | null): Address | null {
  if (!token) return null;
  const payload = verifySignedPayload<SessionTokenPayload>(token.trim());
  if (
    !payload ||
    payload.kind !== 'siwe_session' ||
    !payload.sub ||
    Date.now() > payload.exp
  ) {
    return null;
  }
  try {
    return getAddress(payload.sub);
  } catch {
    return null;
  }
}

export function extractBearerToken(c: Context): string | null {
  const authHeader = c.req.header('authorization')?.trim();
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const altHeader = c.req.header('x-auth-token')?.trim();
  return altHeader || null;
}

export function requireSessionAddress(c: Context, expectedAddress?: string): Address {
  const token = extractBearerToken(c);
  const authed = verifySessionToken(token);
  if (!authed) {
    throw new SessionAuthError('Wallet session required. Please sign in once with your wallet.', 401);
  }
  if (expectedAddress && getAddress(expectedAddress).toLowerCase() !== authed.toLowerCase()) {
    throw new SessionAuthError('Authenticated wallet does not match target address.', 403);
  }
  return authed;
}

export class SessionAuthError extends Error {
  readonly status: 401 | 403;

  constructor(message: string, status: 401 | 403 = 401) {
    super(message);
    this.name = 'SessionAuthError';
    this.status = status;
  }
}
