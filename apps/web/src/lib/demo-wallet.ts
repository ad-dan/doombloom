import {
  BaseMessageSignerWalletAdapter,
  WalletConnectionError,
  WalletNotConnectedError,
  WalletReadyState,
  WalletSignMessageError,
  WalletSignTransactionError,
  type SupportedTransactionVersions,
  type TransactionOrVersionedTransaction,
  type WalletName,
} from '@solana/wallet-adapter-base';
import { ed25519 } from '@noble/curves/ed25519';
import { Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js';

export const DEMO_WALLET_NAME = 'Demo Wallet' as WalletName<'Demo Wallet'>;
const DEMO_WALLET_STORAGE_KEY = 'doomorbloom_demo_wallet_v1';

const DEMO_WALLET_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#9AE6B4" stroke="#141414" stroke-width="4"/><path d="M18 24h28a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4V28a4 4 0 0 1 4-4z" fill="#FFFDF7" stroke="#141414" stroke-width="3.5"/><circle cx="40" cy="35" r="3.5" fill="#141414"/><path d="M22 24v-4a6 6 0 0 1 6-6h12" fill="none" stroke="#141414" stroke-width="3.5" stroke-linecap="round"/></svg>',
  );

function loadOrCreateDemoKeypair(): Keypair {
  if (typeof window === 'undefined') {
    throw new WalletConnectionError('Demo Wallet is only available in the browser.');
  }
  try {
    const raw = window.localStorage.getItem(DEMO_WALLET_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as number[];
      if (Array.isArray(parsed) && parsed.length === 64) {
        return Keypair.fromSecretKey(Uint8Array.from(parsed));
      }
    }
  } catch {
    // Ignore corrupt storage and generate a fresh keypair
  }

  const kp = Keypair.generate();
  try {
    window.localStorage.setItem(
      DEMO_WALLET_STORAGE_KEY,
      JSON.stringify(Array.from(kp.secretKey)),
    );
  } catch {
    // Ignore storage quota errors; keypair stays active in memory for this session
  }
  return kp;
}

export function clearStoredDemoWallet(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DEMO_WALLET_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export class DemoWalletAdapter extends BaseMessageSignerWalletAdapter<'Demo Wallet'> {
  name = DEMO_WALLET_NAME;
  url = 'https://doblo.vercel.app';
  icon = DEMO_WALLET_ICON;
  supportedTransactionVersions: SupportedTransactionVersions = new Set(['legacy', 0]);

  #keypair: Keypair | null = null;
  #publicKey: PublicKey | null = null;
  #connecting = false;

  get publicKey(): PublicKey | null {
    return this.#publicKey;
  }

  get connecting(): boolean {
    return this.#connecting;
  }

  get readyState(): WalletReadyState {
    return typeof window === 'undefined'
      ? WalletReadyState.Unsupported
      : WalletReadyState.Loadable;
  }

  async connect(): Promise<void> {
    if (this.connected || this.connecting) return;
    this.#connecting = true;
    try {
      const kp = loadOrCreateDemoKeypair();
      this.#keypair = kp;
      this.#publicKey = kp.publicKey;
      this.emit('connect', kp.publicKey);
    } catch (err) {
      const error =
        err instanceof WalletConnectionError
          ? err
          : new WalletConnectionError(err instanceof Error ? err.message : 'Demo Wallet failed.');
      this.emit('error', error);
      throw error;
    } finally {
      this.#connecting = false;
    }
  }

  async disconnect(): Promise<void> {
    if (!this.#publicKey && !this.#keypair) return;
    this.#keypair = null;
    this.#publicKey = null;
    this.emit('disconnect');
  }

  async signTransaction<
    T extends TransactionOrVersionedTransaction<this['supportedTransactionVersions']>,
  >(transaction: T): Promise<T> {
    const kp = this.#keypair;
    if (!kp) throw new WalletNotConnectedError();

    try {
      if (transaction instanceof VersionedTransaction || 'version' in transaction) {
        (transaction as VersionedTransaction).sign([kp]);
      } else {
        transaction.partialSign(kp);
      }
      return transaction;
    } catch (err) {
      const error = new WalletSignTransactionError(
        err instanceof Error ? err.message : 'Failed to sign transaction with Demo Wallet.',
        err,
      );
      this.emit('error', error);
      throw error;
    }
  }

  async signMessage(message: Uint8Array): Promise<Uint8Array> {
    const kp = this.#keypair;
    if (!kp) throw new WalletNotConnectedError();

    try {
      return ed25519.sign(message, kp.secretKey.slice(0, 32));
    } catch (err) {
      const error = new WalletSignMessageError(
        err instanceof Error ? err.message : 'Failed to sign message with Demo Wallet.',
        err,
      );
      this.emit('error', error);
      throw error;
    }
  }
}
