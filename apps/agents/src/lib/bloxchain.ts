import officialAddresses from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' };
import {
  ALL_ERROR_ABI,
  BasicFactory,
  EngineBlox,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GuardController,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  RuntimeRBAC,
  TxAction,
  assertNetworkIsOfficial,
  basicFactorySendGasLimit,
  createBitmapFromActions,
  getOfficialAddress,
  getOfficialBasicMint,
  metaTxDeadlineFor,
  resolveOfficialNetwork,
  type MetaTransaction,
} from '@bloxchain/sdk';
import {
  SEPOLIA_ADDRESSES,
  SEPOLIA_CHAIN_ID,
  SUPPORTED_DEPOSIT_ASSETS,
  doomBloomMarketSimAbi,
} from '@doomorbloom/shared';
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

export const TRADER_ROLE_NAME = 'TRADER_ROLE';
export const TRADER_ROLE_HASH = keccak256(toBytes(TRADER_ROLE_NAME));

export const DOOMBLOOM_COMBINED_ERROR_ABI = [...ALL_ERROR_ABI, ...doomBloomMarketSimAbi] as const;

export interface GuardedFunctionSpec {
  signature: string;
  selector: Hex;
  operationName: string;
  targets: readonly Address[];
}

export const DOOMBLOOM_GUARDED_SPECS: readonly GuardedFunctionSpec[] = [
  {
    signature: 'deposit()',
    selector: toFunctionSelector('deposit()'),
    operationName: 'WETH_DEPOSIT',
    targets: [SEPOLIA_ADDRESSES.tokens.weth],
  },
  {
    signature: 'approve(address,uint256)',
    selector: toFunctionSelector('approve(address,uint256)'),
    operationName: 'ERC20_APPROVE',
    targets: Array.from(
      new Set([
        SEPOLIA_ADDRESSES.tokens.weth,
        SEPOLIA_ADDRESSES.tokens.usdc,
        ...SUPPORTED_DEPOSIT_ASSETS.filter((a) => !a.isNative).map((a) => a.address),
      ]),
    ),
  },
  {
    signature: 'transfer(address,uint256)',
    selector: toFunctionSelector('transfer(address,uint256)'),
    operationName: 'ERC20_TRANSFER',
    targets: [SEPOLIA_ADDRESSES.tokens.usdc],
  },
  {
    signature: 'execute(address,address,uint256,bytes,bytes[],uint256)',
    selector: toFunctionSelector('execute(address,address,uint256,bytes,bytes[],uint256)'),
    operationName: 'UNISWAP_PROXY_SWAP',
    targets: [SEPOLIA_ADDRESSES.uniswap.permit2DisabledProxy],
  },
  {
    signature: 'execute(bytes,bytes[],uint256)',
    selector: toFunctionSelector('execute(bytes,bytes[],uint256)'),
    operationName: 'UNISWAP_UNIVERSAL_SWAP',
    targets: [SEPOLIA_ADDRESSES.uniswap.universalRouter],
  },
  {
    signature: 'creditUserBalance(address,bytes32,uint256)',
    selector: toFunctionSelector('creditUserBalance(address,bytes32,uint256)'),
    operationName: 'DOOMBLOOM_CREDIT_WALLET',
    targets: [SEPOLIA_ADDRESSES.contracts.marketSim],
  },
  {
    signature: 'openPositionsFromBalance(bytes32,address,(bytes32,string,bool,uint16,uint256)[])',
    selector: toFunctionSelector(
      'openPositionsFromBalance(bytes32,address,(bytes32,string,bool,uint16,uint256)[])',
    ),
    operationName: 'DOOMBLOOM_OPEN_POS_BAL',
    targets: [SEPOLIA_ADDRESSES.contracts.marketSim],
  },
  {
    signature: 'openPositions(bytes32,address,(bytes32,string,bool,uint16,uint256)[])',
    selector: toFunctionSelector(
      'openPositions(bytes32,address,(bytes32,string,bool,uint16,uint256)[])',
    ),
    operationName: 'DOOMBLOOM_OPEN_POSITIONS',
    targets: [SEPOLIA_ADDRESSES.contracts.marketSim],
  },
  {
    signature: 'settlePosition(uint256,bool)',
    selector: toFunctionSelector('settlePosition(uint256,bool)'),
    operationName: 'DOOMBLOOM_SETTLE_POSITION',
    targets: [SEPOLIA_ADDRESSES.contracts.marketSim],
  },
  {
    signature: 'closePositions(uint256[],uint256[])',
    selector: toFunctionSelector('closePositions(uint256[],uint256[])'),
    operationName: 'DOOMBLOOM_CLOSE_POSITIONS',
    targets: [SEPOLIA_ADDRESSES.contracts.marketSim],
  },
];

export const GUARDED_SUPPORTED_ACTIONS: TxAction[] = [
  TxAction.EXECUTE_TIME_DELAY_REQUEST,
  TxAction.EXECUTE_TIME_DELAY_APPROVE,
  TxAction.SIGN_META_REQUEST_AND_APPROVE,
  TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
];

export const TRADER_ACTIONS: TxAction[] = [
  TxAction.EXECUTE_TIME_DELAY_REQUEST,
  TxAction.SIGN_META_REQUEST_AND_APPROVE,
];

export const BROADCASTER_ACTIONS: TxAction[] = [
  TxAction.EXECUTE_TIME_DELAY_APPROVE,
  TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
];

export const TRADER_ACTIONS_BITMAP = Number(createBitmapFromActions(TRADER_ACTIONS));
export const BROADCASTER_ACTIONS_BITMAP = Number(createBitmapFromActions(BROADCASTER_ACTIONS));

export function resolveSepoliaBloxchainNetwork() {
  const network = resolveOfficialNetwork(officialAddresses as never, SEPOLIA_CHAIN_ID);
  assertNetworkIsOfficial(network);
  const { factory, implementation } = getOfficialBasicMint(network);
  const guardDefinitions = getOfficialAddress(network, 'GuardControllerDefinitions');
  const rbacDefinitions = getOfficialAddress(network, 'RuntimeRBACDefinitions');
  const cloneGasLimit = basicFactorySendGasLimit(network);

  return {
    network,
    factory,
    implementation,
    guardDefinitions,
    rbacDefinitions,
    cloneGasLimit,
  };
}

export function createSepoliaPublicClient(rpcUrl: string): PublicClient {
  return createPublicClient({
    chain: sepolia,
    transport: http(rpcUrl),
  });
}

export function createSepoliaWalletClient(rpcUrl: string, privateKey: Hex): WalletClient {
  return createWalletClient({
    account: privateKeyToAccount(privateKey),
    chain: sepolia,
    transport: http(rpcUrl),
  });
}

export function createBasicFactoryClient(
  publicClient: PublicClient,
  walletClient?: WalletClient,
): BasicFactory {
  const { factory, cloneGasLimit } = resolveSepoliaBloxchainNetwork();
  return new BasicFactory(publicClient, walletClient, factory, sepolia, cloneGasLimit);
}

export function createGovernedAccountClients(params: {
  publicClient: PublicClient;
  walletClient?: WalletClient;
  accountAddress: Address;
  readAs?: Address;
}) {
  const { publicClient, walletClient, accountAddress, readAs } = params;
  const guardController = new GuardController(
    publicClient,
    walletClient,
    accountAddress,
    sepolia,
    readAs,
  );
  const runtimeRbac = new RuntimeRBAC(
    publicClient,
    walletClient,
    accountAddress,
    sepolia,
    readAs,
  );
  const metaTxSigner = new MetaTransactionSigner(
    publicClient,
    walletClient,
    accountAddress,
    sepolia,
  );

  return {
    guardController,
    runtimeRbac,
    metaTxSigner,
  };
}

export interface SignGuardedMetaTxInput {
  accountAddress: Address;
  signerAddress: Address;
  signerPrivateKey: Hex;
  target: Address;
  value?: bigint;
  gasLimit?: bigint;
  selector: Hex;
  executionParams: Hex;
  operationType?: Hex;
  ttlSeconds?: bigint;
}

/**
 * Generates an on-chain EIP-712 digest for `requestAndApproveExecution` and signs the raw
 * contract digest via `MetaTransactionSigner` (never `personal_sign`).
 */
export async function signGuardedMetaTx(
  publicClient: PublicClient,
  guardController: GuardController,
  metaTxSigner: MetaTransactionSigner,
  input: SignGuardedMetaTxInput,
): Promise<MetaTransaction> {
  const operationType =
    input.operationType ??
    (await guardController.getFunctionSchema(input.selector, input.signerAddress)).operationType;

  const deadline = await metaTxDeadlineFor(publicClient, input.ttlSeconds ?? 600n);
  const metaTxParams = await guardController.createMetaTxParams(
    input.accountAddress,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    TxAction.SIGN_META_REQUEST_AND_APPROVE,
    deadline,
    0n,
    input.signerAddress,
  );

  const txParams = MetaTransactionBuilder.createTxParams(
    input.signerAddress,
    input.target,
    input.value ?? 0n,
    input.gasLimit ?? 0n,
    operationType,
    input.selector,
    input.executionParams,
  );

  return metaTxSigner.createSignedMetaTransactionForNew(
    txParams,
    metaTxParams,
    input.signerAddress,
    input.signerPrivateKey,
  );
}

/**
 * Waits until a load-balanced RPC node catches up to at least `minNonce` for `signer`.
 */
export async function waitForSignerNonce(
  guardController: GuardController,
  signer: Address,
  minNonce: bigint,
  readAs: Address,
  maxAttempts = 10,
): Promise<bigint> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const current = await guardController.getSignerNonce(signer, readAs);
    if (current >= minNonce) return current;
    await new Promise((r) => setTimeout(r, 1_500));
  }
  return guardController.getSignerNonce(signer, readAs);
}

/**
 * Retries a Bloxchain transaction submission up to 3 times if a load-balanced RPC
 * node lags briefly on signer nonce during pre-flight simulation.
 */
export async function sendWithNonceRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < maxRetries && msg.includes('InvalidNonce')) {
        await new Promise((r) => setTimeout(r, 1_500));
        continue;
      }
      throw err;
    }
  }
}

/**
 * Broadcasts a pre-signed meta-transaction using `WARDEN` (`BROADCASTER_ROLE`) and
 * asserts that the inner EngineBlox record finished with `COMPLETED`.
 */
export async function executeSignedMetaTxAsBroadcaster(
  guardController: GuardController,
  metaTx: MetaTransaction,
  broadcasterAddress: Address,
  gas: bigint = 15_000_000n,
): Promise<{ txHash: Hex; receipt: TransactionReceipt }> {
  const txResult = await sendWithNonceRetry(() =>
    guardController.requestAndApproveExecution(metaTx, {
      from: broadcasterAddress,
      gas,
    }),
  );
  const receipt = await guardController.waitForTransactionAndAssertInner(txResult, {
    abi: DOOMBLOOM_COMBINED_ERROR_ABI,
  });
  return {
    txHash: receipt.transactionHash,
    receipt,
  };
}

export const BLOXCHAIN_BUILTIN_ROLES = {
  OWNER_ROLE: EngineBlox.OWNER_ROLE as Hex,
  BROADCASTER_ROLE: EngineBlox.BROADCASTER_ROLE as Hex,
  RECOVERY_ROLE: EngineBlox.RECOVERY_ROLE as Hex,
} as const;
