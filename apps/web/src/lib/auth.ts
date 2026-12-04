import type { Address, Hex } from 'viem';
import { createSiweMessage } from 'viem/siwe';
import { sepolia } from 'wagmi/chains';

const SESSION_PREFIX = 'doomorbloom_siwe_session_';
const EXPIRY_BUFFER_MS = 5 * 60_000;

export interface StoredSiweSession {
  token: string;
  address: Address;
  expiresAt: string;
}

function storageKey(address: string): string {
  return `${SESSION_PREFIX}${address.toLowerCase()}`;
}

export function getStoredSiweSession(address?: string | null): StoredSiweSession | null {
  if (typeof window === 'undefined' || !address) return null;
  try {
    const raw = window.localStorage.getItem(storageKey(address));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSiweSession;
    if (!parsed?.token || !parsed?.expiresAt) return null;
    const exp = Date.parse(parsed.expiresAt);
    if (!Number.isFinite(exp) || Date.now() >= exp - EXPIRY_BUFFER_MS) {
      window.localStorage.removeItem(storageKey(address));
      return null;
    }
    if (parsed.address.toLowerCase() !== address.toLowerCase()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function storeSiweSession(session: StoredSiweSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(session.address), JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

export function clearStoredSiweSession(address?: string | null): void {
  if (typeof window === 'undefined' || !address) return;
  try {
    window.localStorage.removeItem(storageKey(address));
  } catch {
    // ignore storage errors
  }
}

export async function authenticateWithSiwe(params: {
  address: Address;
  signMessageAsync: (args: { message: string }) => Promise<Hex>;
}): Promise<StoredSiweSession> {
  const nonceRes = await fetch(
    `/api/backend/api/auth/nonce?address=${encodeURIComponent(params.address)}`,
    { cache: 'no-store' },
  );
  const nonceJson = (await nonceRes.json().catch(() => ({}))) as {
    nonce?: string;
    nonceToken?: string;
    error?: string;
  };
  if (!nonceRes.ok || !nonceJson.nonce || !nonceJson.nonceToken) {
    throw new Error(nonceJson.error || `Failed to start wallet sign-in (HTTP ${nonceRes.status})`);
  }

  const message = createSiweMessage({
    address: params.address,
    chainId: sepolia.id,
    domain: window.location.host,
    nonce: nonceJson.nonce,
    uri: window.location.origin,
    version: '1',
    statement:
      'Sign in once to DoomOrBloom to manage your Wallet limits and place bets without extra popups.',
  });

  const signature = await params.signMessageAsync({ message });

  const verifyRes = await fetch('/api/backend/api/auth/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message,
      signature,
      nonceToken: nonceJson.nonceToken,
    }),
  });
  const verifyJson = (await verifyRes.json().catch(() => ({}))) as {
    token?: string;
    address?: Address;
    expiresAt?: string;
    error?: string;
  };
  if (!verifyRes.ok || !verifyJson.token || !verifyJson.address || !verifyJson.expiresAt) {
    throw new Error(verifyJson.error || `Wallet sign-in failed (HTTP ${verifyRes.status})`);
  }

  const session: StoredSiweSession = {
    token: verifyJson.token,
    address: verifyJson.address,
    expiresAt: verifyJson.expiresAt,
  };
  storeSiweSession(session);
  return session;
}
