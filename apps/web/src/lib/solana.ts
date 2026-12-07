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
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  VersionedTransaction,
} from '@solana/web3.js';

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
  if (
    !configured ||
    configured.startsWith('/') ||
    /orbitflare\.com/i.test(configured) ||
    configured === SOLANA_DEFAULT_DEVNET_RPC
  ) {
    const proxyPath = configured?.startsWith('/') ? configured : '/api/rpc';
    return `${window.location.origin}${proxyPath}`;
  }
  return configured;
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
}): Promise<{ signatures: string[]; primarySignature: string }> {
  if (params.serializedTxs.length === 0) {
    throw new Error('No prepared transaction returned by backend.');
  }

  const signatures: string[] = [];
  for (const encoded of params.serializedTxs) {
    const vtx = deserializeVersionedTx(encoded);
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
