import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import { PublicKey } from '@solana/web3.js';

const CHALLENGE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

interface PendingChallenge {
  userAddress: string;
  expiresAt: number;
}

const pendingChallenges = new Map<string, PendingChallenge>();
const consumedNonces = new Map<string, number>();

function getSessionSecret(): Buffer {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) {
    return createHash('sha256').update(explicit).digest();
  }
  const fallbackSeed =
    process.env.WARDEN_KEYPAIR?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    'doblo-dev-secret';
  return createHash('sha256').update(`${fallbackSeed}:doblo-session-v1`).digest();
}

function pruneExpiredMaps(now: number): void {
  for (const [k, v] of pendingChallenges.entries()) {
    if (v.expiresAt <= now) pendingChallenges.delete(k);
  }
  for (const [k, exp] of consumedNonces.entries()) {
    if (exp <= now) consumedNonces.delete(k);
  }
}

function signChallengeNonceTag(randHex: string, userAddress: string, issuedAt: string): string {
  return createHmac('sha256', getSessionSecret())
    .update(`${randHex}:${userAddress}:${issuedAt}`)
    .digest('hex')
    .slice(0, 16);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function signTokenPayload(payloadB64: string): string {
  return createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
}

export function createAuthChallenge(userAddress: string): {
  userAddress: string;
  nonce: string;
  issuedAt: string;
  message: string;
} {
  const pubkey = new PublicKey(userAddress.trim());
  const normalizedAddress = pubkey.toBase58();
  const now = Date.now();
  pruneExpiredMaps(now);

  const randHex = randomBytes(16).toString('hex');
  const issuedAt = new Date(now).toISOString();
  const tag = signChallengeNonceTag(randHex, normalizedAddress, issuedAt);
  const nonce = `${randHex}.${tag}`;

  pendingChallenges.set(nonce, {
    userAddress: normalizedAddress,
    expiresAt: now + CHALLENGE_TTL_MS,
  });

  const message = [
    'Sign in to Doblo (Solana Devnet)',
    `Wallet: ${normalizedAddress}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join('\n');

  return {
    userAddress: normalizedAddress,
    nonce,
    issuedAt,
    message,
  };
}

export function verifyAuthChallenge(params: {
  userAddress: string;
  message: string;
  signature: string;
}): {
  token: string;
  userAddress: string;
  expiresAt: number;
} {
  const pubkey = new PublicKey(params.userAddress.trim());
  const normalizedAddress = pubkey.toBase58();
  const now = Date.now();
  pruneExpiredMaps(now);

  const lines = params.message.split(/\r?\n/);
  const walletLine = lines.find((l) => l.startsWith('Wallet: '))?.slice('Wallet: '.length).trim();
  const nonceLine = lines.find((l) => l.startsWith('Nonce: '))?.slice('Nonce: '.length).trim();
  const issuedAtLine = lines
    .find((l) => l.startsWith('Issued At: '))
    ?.slice('Issued At: '.length)
    .trim();

  if (!walletLine || !nonceLine || !issuedAtLine) {
    throw new HttpError(400, 'Malformed sign-in challenge message.');
  }
  if (walletLine !== normalizedAddress) {
    throw new HttpError(400, 'Challenge wallet does not match userAddress.');
  }

  const issuedMs = Date.parse(issuedAtLine);
  if (!Number.isFinite(issuedMs) || now - issuedMs > CHALLENGE_TTL_MS || issuedMs - now > 60_000) {
    throw new HttpError(401, 'Sign-in challenge expired. Please sign in again.');
  }

  if (consumedNonces.has(nonceLine)) {
    throw new HttpError(401, 'Sign-in challenge already used.');
  }

  const [randHex, providedTag] = nonceLine.split('.');
  if (!randHex || !providedTag || !/^[0-9a-f]{32}$/.test(randHex)) {
    throw new HttpError(400, 'Invalid challenge nonce format.');
  }

  const expectedTag = signChallengeNonceTag(randHex, normalizedAddress, issuedAtLine);
  const providedBuf = Buffer.from(providedTag, 'utf8');
  const expectedBuf = Buffer.from(expectedTag, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    throw new HttpError(401, 'Invalid challenge nonce.');
  }

  const pending = pendingChallenges.get(nonceLine);
  if (pending) {
    if (pending.userAddress !== normalizedAddress || pending.expiresAt <= now) {
      pendingChallenges.delete(nonceLine);
      throw new HttpError(401, 'Sign-in challenge expired or invalid.');
    }
    pendingChallenges.delete(nonceLine);
  }

  let sigBuf: Buffer;
  try {
    sigBuf = Buffer.from(params.signature.trim(), 'base64');
  } catch {
    throw new HttpError(400, 'Invalid base64 signature.');
  }
  if (sigBuf.length !== 64) {
    throw new HttpError(400, 'Expected 64-byte Ed25519 signature.');
  }

  const spkiKey = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, pubkey.toBuffer()]),
    format: 'der',
    type: 'spki',
  });
  const ok = verify(null, Buffer.from(params.message, 'utf8'), spkiKey, sigBuf);
  if (!ok) {
    throw new HttpError(401, 'Wallet signature verification failed.');
  }

  consumedNonces.set(nonceLine, now + CHALLENGE_TTL_MS);

  const expiresAt = now + SESSION_TTL_MS;
  const payloadB64 = base64UrlEncode(
    JSON.stringify({
      sub: normalizedAddress,
      iat: now,
      exp: expiresAt,
    }),
  );
  const sigB64 = signTokenPayload(payloadB64);

  return {
    token: `${payloadB64}.${sigB64}`,
    userAddress: normalizedAddress,
    expiresAt,
  };
}

export function verifySessionToken(
  token: string,
): { userAddress: string; expiresAt: number } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = signTokenPayload(payloadB64);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return null;
    }
    const pub = new PublicKey(parsed.sub);
    return {
      userAddress: pub.toBase58(),
      expiresAt: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function requireAuthenticatedWallet(
  authHeader: string | undefined,
  expectedUserAddress?: string,
): string {
  const raw = authHeader?.trim() ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(raw);
  if (!match?.[1]) {
    throw new HttpError(401, 'Wallet sign-in required. Please sign the session message.');
  }

  const session = verifySessionToken(match[1]);
  if (!session) {
    throw new HttpError(401, 'Wallet session expired or invalid. Please sign in again.');
  }

  if (expectedUserAddress && session.userAddress !== expectedUserAddress.trim()) {
    throw new HttpError(401, 'Authenticated wallet does not match userAddress.');
  }

  return session.userAddress;
}
