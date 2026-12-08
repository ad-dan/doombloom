import {
  PREDICT_DEVNET_USDC_MINT,
  PREDICT_PM_AMM_PROGRAM_ID,
  SOLANA_DEFAULT_DEVNET_RPC,
  confirmSignatureByPolling,
} from '@doomorbloom/shared';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import type { Adapter, SendTransactionOptions } from '@solana/wallet-adapter-base';
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  VersionedTransaction,
} from '@solana/web3.js';

export const SOLANA_DEVNET_CHAIN = 'solana:devnet';

export interface WalletDevnetStatus {
  isStandardWallet: boolean;
  walletName: string | null;
  supportedChains: string[];
  supportsDevnet: boolean;
  needsDevnetSetup: boolean;
}

interface StandardAccountLike {
  address: string;
  chains?: readonly string[];
  features?: readonly string[];
}

interface StandardWalletLike {
  accounts?: readonly StandardAccountLike[];
  features?: Record<string, unknown>;
}

interface StandardAdapterLike {
  name: string;
  standard?: boolean;
  wallet?: StandardWalletLike;
}

function appendClusterDevnet(urlString: string): string {
  if (/\bdevnet\b/i.test(urlString)) return urlString;
  const separator = urlString.includes('?') ? '&' : '?';
  return `${urlString}${separator}cluster=devnet`;
}

export function getSolanaRpcUrl(): string {
  if (typeof window === 'undefined') {
    const serverUrl = process.env.SOLANA_RPC_URL?.trim();
    if (serverUrl && /^https?:\/\//i.test(serverUrl)) return serverUrl;
    const publicUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim();
    if (publicUrl && /^https?:\/\//i.test(publicUrl)) return publicUrl;
    return SOLANA_DEFAULT_DEVNET_RPC;
  }

  const configured = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim();
  // Route browser calls through the same-origin /api/rpc proxy so OrbitFlare keys stay server-side
  // and browsers never hit OrbitFlare's 400 response on CORS OPTIONS preflight.
  // Include cluster=devnet so @solana/wallet-standard-util's getChainForEndpoint() resolves
  // "solana:devnet" instead of falling back to "solana:mainnet" or "solana:localnet".
  if (
    !configured ||
    configured.startsWith('/') ||
    /orbitflare\.com/i.test(configured) ||
    configured === SOLANA_DEFAULT_DEVNET_RPC
  ) {
    const proxyPath = configured?.startsWith('/') ? configured : '/api/rpc';
    return appendClusterDevnet(`${window.location.origin}${proxyPath}`);
  }
  return configured;
}

export function getStandardWalletAdapter(
  adapter: Adapter | null | undefined,
): StandardAdapterLike | null {
  if (!adapter) return null;
  const candidate = adapter as unknown as StandardAdapterLike;
  if (candidate.standard === true && candidate.wallet) {
    return candidate;
  }
  return null;
}

export function getWalletDevnetStatus(
  adapter: Adapter | null | undefined,
  walletAddress: string | null,
): WalletDevnetStatus {
  const walletName = adapter?.name ?? null;
  const standardAdapter = getStandardWalletAdapter(adapter);
  if (!standardAdapter || !walletAddress) {
    return {
      isStandardWallet: Boolean(standardAdapter),
      walletName,
      supportedChains: [],
      supportsDevnet: true,
      needsDevnetSetup: false,
    };
  }

  const accounts = standardAdapter.wallet?.accounts ?? [];
  const activeAccount =
    accounts.find((acc) => acc.address === walletAddress) ?? accounts[0];
  const supportedChains = Array.isArray(activeAccount?.chains)
    ? [...activeAccount.chains]
    : [];

  // Only flag a mismatch when the wallet explicitly advertises supported chains
  // and omits solana:devnet (e.g. MetaMask with only Solana Mainnet enabled).
  const hasExplicitChains = supportedChains.length > 0;
  const supportsDevnet = !hasExplicitChains || supportedChains.includes(SOLANA_DEVNET_CHAIN);

  return {
    isStandardWallet: true,
    walletName,
    supportedChains,
    supportsDevnet,
    needsDevnetSetup: hasExplicitChains && !supportsDevnet,
  };
}

export function formatDevnetMismatchMessage(status: WalletDevnetStatus): string {
  const label = status.walletName || 'Your wallet';
  const isMetaMask = /metamask/i.test(label);
  if (isMetaMask) {
    return `${label} only has Solana Mainnet enabled here. Enable test networks / Solana Devnet in MetaMask extension settings, then disconnect and reconnect.`;
  }
  return `${label} does not expose Solana Devnet (${status.supportedChains.join(', ') || 'Mainnet only'}). Switch your wallet network to Solana Devnet and reconnect.`;
}

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const digits = [0];
  for (let i = 0; i < bytes.length; i += 1) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length && bytes[i] === 0; i += 1) {
    out += BASE58_ALPHABET[0];
  }
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += BASE58_ALPHABET[digits[i]];
  }
  return out;
}

export async function sendVersionedTxOnDevnet(params: {
  transaction: VersionedTransaction;
  connection: Connection;
  adapter: Adapter | null | undefined;
  walletAddress: string | null;
  fallbackSendTransaction: (
    transaction: VersionedTransaction,
    connection: Connection,
    options?: SendTransactionOptions,
  ) => Promise<string>;
  options?: SendTransactionOptions;
}): Promise<string> {
  const status = getWalletDevnetStatus(params.adapter, params.walletAddress);
  if (status.needsDevnetSetup) {
    throw new Error(formatDevnetMismatchMessage(status));
  }

  const standardAdapter = getStandardWalletAdapter(params.adapter);
  const endpointHasDevnet = /\bdevnet\b/i.test(params.connection.rpcEndpoint);

  // If a custom RPC URL is configured without "devnet" in its URL, StandardWalletAdapter
  // would fall back to "solana:mainnet". Call the Wallet Standard feature directly with
  // chain: "solana:devnet" so the wallet never signs against Mainnet.
  if (standardAdapter && !endpointHasDevnet && standardAdapter.wallet) {
    const accounts = standardAdapter.wallet.accounts ?? [];
    const activeAccount =
      accounts.find((acc) => acc.address === params.walletAddress) ?? accounts[0];
    const features = standardAdapter.wallet.features ?? {};
    const signAndSend = features['solana:signAndSendTransaction'] as
      | {
          signAndSendTransaction: (input: {
            account: StandardAccountLike;
            chain: string;
            transaction: Uint8Array;
            options?: Record<string, unknown>;
          }) => Promise<Array<{ signature: Uint8Array }>>;
        }
      | undefined;

    if (
      activeAccount &&
      signAndSend &&
      (!activeAccount.features ||
        activeAccount.features.includes('solana:signAndSendTransaction'))
    ) {
      const serialized = params.transaction.serialize();
      const [output] = await signAndSend.signAndSendTransaction({
        account: activeAccount,
        chain: SOLANA_DEVNET_CHAIN,
        transaction: serialized,
        options: {
          preflightCommitment:
            params.options?.preflightCommitment || params.connection.commitment || 'confirmed',
          skipPreflight: params.options?.skipPreflight,
          maxRetries: params.options?.maxRetries,
          minContextSlot: params.options?.minContextSlot,
        },
      });
      if (!output?.signature) {
        throw new Error('Wallet did not return a transaction signature.');
      }
      return encodeBase58(output.signature);
    }

    const signTx = features['solana:signTransaction'] as
      | {
          signTransaction: (input: {
            account: StandardAccountLike;
            chain: string;
            transaction: Uint8Array;
            options?: Record<string, unknown>;
          }) => Promise<Array<{ signedTransaction: Uint8Array }>>;
        }
      | undefined;

    if (
      activeAccount &&
      signTx &&
      (!activeAccount.features || activeAccount.features.includes('solana:signTransaction'))
    ) {
      const serialized = params.transaction.serialize();
      const [output] = await signTx.signTransaction({
        account: activeAccount,
        chain: SOLANA_DEVNET_CHAIN,
        transaction: serialized,
        options: {
          preflightCommitment:
            params.options?.preflightCommitment || params.connection.commitment || 'confirmed',
          minContextSlot: params.options?.minContextSlot,
        },
      });
      if (!output?.signedTransaction) {
        throw new Error('Wallet did not return a signed transaction.');
      }
      return params.connection.sendRawTransaction(output.signedTransaction, {
        ...params.options,
        preflightCommitment:
          params.options?.preflightCommitment || params.connection.commitment || 'confirmed',
      });
    }
  }

  try {
    return await params.fallbackSendTransaction(
      params.transaction,
      params.connection,
      params.options,
    );
  } catch (err) {
    if (err instanceof Error && !err.message.trim()) {
      throw new Error(
        `Wallet rejected the Solana Devnet transaction. Ensure ${status.walletName || 'your wallet'} supports Solana Devnet and is connected to Devnet.`,
      );
    }
    throw err;
  }
}

export function getPublicPmAmmProgramId(): string {
  return (
    process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID?.trim() || PREDICT_PM_AMM_PROGRAM_ID
  );
}

export function getPublicUsdcMint(): PublicKey {
  return new PublicKey(
    process.env.NEXT_PUBLIC_USDC_MINT?.trim() || PREDICT_DEVNET_USDC_MINT,
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function signWalletMessage(params: {
  message: string;
  adapter: Adapter | null | undefined;
  walletAddress: string | null;
  fallbackSignMessage?: ((message: Uint8Array) => Promise<Uint8Array>) | undefined;
}): Promise<string> {
  const encoded = new TextEncoder().encode(params.message);

  if (params.fallbackSignMessage) {
    const sigBytes = await params.fallbackSignMessage(encoded);
    return bytesToBase64(sigBytes);
  }

  const standardAdapter = getStandardWalletAdapter(params.adapter);
  if (standardAdapter?.wallet) {
    const accounts = standardAdapter.wallet.accounts ?? [];
    const activeAccount =
      accounts.find((acc) => acc.address === params.walletAddress) ?? accounts[0];
    const features = standardAdapter.wallet.features ?? {};
    const signMsg = features['solana:signMessage'] as
      | {
          signMessage: (input: {
            account: StandardAccountLike;
            message: Uint8Array;
          }) => Promise<Array<{ signature: Uint8Array }>>;
        }
      | undefined;

    if (activeAccount && signMsg) {
      const [output] = await signMsg.signMessage({
        account: activeAccount,
        message: encoded,
      });
      if (!output?.signature) {
        throw new Error('Wallet did not return a message signature.');
      }
      return bytesToBase64(output.signature);
    }
  }

  throw new Error('Connected wallet does not support message signing.');
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.trim();
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function deserializeVersionedTx(base64: string): VersionedTransaction {
  return VersionedTransaction.deserialize(decodeBase64ToBytes(base64));
}

export async function fetchDevnetBalances(
  connection: Connection,
  owner: PublicKey,
): Promise<{ sol: number; usdc: number }> {
  const usdcMint = getPublicUsdcMint();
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
    const view = new DataView(
      ataInfo.data.buffer,
      ataInfo.data.byteOffset,
      ataInfo.data.byteLength,
    );
    usdcRaw = view.getBigUint64(64, true);
  }

  return {
    sol: lamports / LAMPORTS_PER_SOL,
    usdc: Number(usdcRaw) / 1_000_000,
  };
}

export type SendWalletTransaction = (
  transaction: VersionedTransaction,
  connection: Connection,
) => Promise<string>;

export async function executePreparedVersionedTxs(params: {
  connection: Connection;
  serializedTxs: string[];
  sendTransaction: SendWalletTransaction;
  simulationOk?: boolean;
  simulationWarning?: string | null;
  onProgress?: (index: number, total: number) => void;
}): Promise<{ signatures: string[]; primarySignature: string }> {
  if (params.serializedTxs.length === 0) {
    throw new Error('No prepared transaction returned by backend.');
  }
  if (
    params.simulationOk === false &&
    params.simulationWarning &&
    !/skipped/i.test(params.simulationWarning)
  ) {
    throw new Error(params.simulationWarning);
  }

  const signatures: string[] = [];
  const total = params.serializedTxs.length;
  for (let i = 0; i < total; i += 1) {
    params.onProgress?.(i, total);
    const vtx = deserializeVersionedTx(params.serializedTxs[i]);
    const sig = await params.sendTransaction(vtx, params.connection);
    const confirmation = await confirmSignatureByPolling(
      params.connection,
      sig,
      'confirmed',
    );
    if (confirmation.value.err) {
      throw new Error(
        `Transaction ${sig} failed on Devnet: ${JSON.stringify(confirmation.value.err)}`,
      );
    }
    signatures.push(sig);
  }

  return {
    signatures,
    primarySignature: signatures[0],
  };
}
