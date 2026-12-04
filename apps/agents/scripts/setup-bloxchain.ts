import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardConfigActionType,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  RUNTIME_RBAC_FUNCTION_SELECTORS,
  RUNTIME_RBAC_OPERATION_TYPES,
  RoleConfigActionType,
  TxAction,
  createBitmapFromActions,
  encodeAddFunctionToRole,
  encodeAddTargetToWhitelist,
  encodeAddWallet,
  encodeCreateRole,
  encodeRegisterFunction,
  flowReadiness,
  formatFlowReadiness,
  guardConfigBatchExecutionParams,
  isAccount,
  metaTxDeadlineFor,
  resolveHandlerForSelectors,
  roleConfigBatchExecutionParams,
  type GuardConfigAction,
  type GuardController,
  type RoleConfigAction,
} from '@bloxchain/sdk';
import {
  SEPOLIA_ADDRESSES,
  doomBloomDepositGatewayAbi,
  doomBloomMarketSimAbi,
} from '@doomorbloom/shared';
import { getAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  BLOXCHAIN_BUILTIN_ROLES,
  BROADCASTER_ACTIONS,
  BROADCASTER_ACTIONS_BITMAP,
  DOOMBLOOM_COMBINED_ERROR_ABI,
  DOOMBLOOM_GUARDED_SPECS,
  GUARDED_SUPPORTED_ACTIONS,
  TRADER_ACTIONS,
  TRADER_ACTIONS_BITMAP,
  TRADER_ROLE_HASH,
  TRADER_ROLE_NAME,
  createBasicFactoryClient,
  createGovernedAccountClients,
  createSepoliaPublicClient,
  createSepoliaWalletClient,
  resolveSepoliaBloxchainNetwork,
  sendWithNonceRetry,
  waitForSignerNonce,
} from '../src/lib/bloxchain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const AGENTS_ENV_PATH = path.join(ROOT_DIR, 'apps/agents/.env');
const CONTRACTS_ENV_PATH = path.join(ROOT_DIR, 'packages/contracts/.env');
const WEB_ENV_PATH = path.join(ROOT_DIR, 'apps/web/.env.local');
const ADDRESSES_PATH = path.join(ROOT_DIR, 'packages/shared/addresses.json');

dotenv.config({ path: AGENTS_ENV_PATH });
dotenv.config({ path: CONTRACTS_ENV_PATH });

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

function upsertEnvVar(filePath: string, key: string, value: string): void {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  const next = pattern.test(content)
    ? content.replace(pattern, `${key}=${value}`)
    : `${content.trimEnd()}\n${key}=${value}\n`;
  fs.writeFileSync(filePath, next);
}

async function submitConfigBatches<T>(params: {
  label: string;
  actions: T[];
  chunkSize: number;
  bloxchainAccount: Address;
  ownerAddress: Address;
  ownerPk: Hex;
  wardenAddress: Address;
  publicClient: ReturnType<typeof createSepoliaPublicClient>;
  guardController: GuardController;
  metaTxSigner: MetaTransactionSigner;
  handlerSelector: Hex;
  operationType: Hex;
  executionSelector: Hex;
  encodeBatch: (batch: T[]) => Hex;
  broadcast: (metaTx: Parameters<GuardController['guardConfigBatchRequestAndApprove']>[0]) => ReturnType<GuardController['guardConfigBatchRequestAndApprove']>;
}) {
  const { actions, chunkSize, guardController, ownerAddress, publicClient } = params;
  let nextNonce = await guardController.getSignerNonce(ownerAddress, ownerAddress);

  for (let i = 0; i < actions.length; i += chunkSize) {
    const batch = actions.slice(i, i + chunkSize);
    console.log(
      `Submitting ${params.label} config batch (${i + 1}-${i + batch.length} of ${actions.length} actions)...`,
    );
    nextNonce = await waitForSignerNonce(guardController, ownerAddress, nextNonce, ownerAddress);
    const deadline = await metaTxDeadlineFor(publicClient, 600n);
    const metaTxParams = {
      ...(await guardController.createMetaTxParams(
        params.bloxchainAccount,
        params.handlerSelector,
        TxAction.SIGN_META_REQUEST_AND_APPROVE,
        deadline,
        0n,
        ownerAddress,
      )),
      nonce: nextNonce,
    };
    const txParams = MetaTransactionBuilder.createTxParams(
      ownerAddress,
      params.bloxchainAccount,
      0n,
      0n,
      params.operationType,
      params.executionSelector,
      params.encodeBatch(batch),
    );
    const signedMetaTx = await params.metaTxSigner.createSignedMetaTransactionForNew(
      txParams,
      metaTxParams,
      ownerAddress,
      params.ownerPk,
    );
    const res = await sendWithNonceRetry(() => params.broadcast(signedMetaTx));
    const receipt = await guardController.waitForTransactionAndAssertInner(res, {
      abi: DOOMBLOOM_COMBINED_ERROR_ABI,
    });
    nextNonce += 1n;
    console.log(`${params.label} config batch succeeded:`, receipt.transactionHash);
  }
}

async function main() {
  const rpcUrl = requireEnv('SEPOLIA_RPC_URL');
  const ownerPk = requireEnv('DEPLOYER_PRIVATE_KEY') as Hex;
  const traderPk = requireEnv('TRADER_PRIVATE_KEY') as Hex;
  const wardenPk = requireEnv('WARDEN_PRIVATE_KEY') as Hex;
  const backupAddress = getAddress(
    requireEnv('BACKUP_ADDRESS') || SEPOLIA_ADDRESSES.actors.backup,
  );

  const ownerAccount = privateKeyToAccount(ownerPk);
  const traderAccount = privateKeyToAccount(traderPk);
  const wardenAccount = privateKeyToAccount(wardenPk);

  const publicClient = createSepoliaPublicClient(rpcUrl);
  const ownerWallet = createSepoliaWalletClient(rpcUrl, ownerPk);
  const wardenWallet = createSepoliaWalletClient(rpcUrl, wardenPk);

  const official = resolveSepoliaBloxchainNetwork();
  const factory = createBasicFactoryClient(publicClient, ownerWallet);
  const factoryImpl = await factory.implementation();
  if (factoryImpl.toLowerCase() !== official.implementation.toLowerCase()) {
    throw new Error(
      `BasicFactory implementation mismatch: got ${factoryImpl}, expected ${official.implementation}`,
    );
  }

  console.log('Resolved official Sepolia BasicFactory:', official.factory);
  console.log('Official BasicAccount implementation:', factoryImpl);
  console.log('Sepolia clone send gas limit:', official.cloneGasLimit.toString());

  // 1. Clone or reuse Shared Bloxchain Governed Account
  const addressesJson = JSON.parse(fs.readFileSync(ADDRESSES_PATH, 'utf8'));
  let bloxchainAccount: Address | null = addressesJson.contracts?.bloxchainAccount ?? null;
  let cloneTxHash: Hex | undefined = addressesJson.deployTxs?.bloxchainClone;

  if (bloxchainAccount) {
    const valid =
      (await factory.isClone(bloxchainAccount)) &&
      (await isAccount(publicClient, bloxchainAccount));
    if (!valid) bloxchainAccount = null;
  }

  if (!bloxchainAccount) {
    console.log('Cloning Shared Bloxchain Governed Account on Sepolia...');
    const cloneRes = await factory.cloneBlox(
      {
        initialOwner: ownerAccount.address,
        broadcaster: wardenAccount.address,
        recovery: backupAddress,
        timeLockPeriodSec: 86_400n, // BasicAccount enforces 1..90 days; auto-execute uses meta-tx
      },
      { from: ownerAccount.address, simulationMode: 'warn-only' },
    );
    const cloneReceipt = await cloneRes.wait();
    if (cloneReceipt.status !== 'success') {
      throw new Error(`cloneBlox reverted: ${cloneReceipt.transactionHash}`);
    }
    const extracted = factory.cloneAddressFromReceipt(cloneReceipt);
    if (!extracted) {
      throw new Error(`Could not extract BloxCloned address from receipt ${cloneReceipt.transactionHash}`);
    }
    bloxchainAccount = getAddress(extracted);
    cloneTxHash = cloneReceipt.transactionHash;
    console.log('Cloned Shared Bloxchain Account:', bloxchainAccount, 'tx:', cloneTxHash);
  } else {
    console.log('Reusing existing Shared Bloxchain Account:', bloxchainAccount);
  }

  // Persist bloxchainAccount into addresses.json and env files
  addressesJson.contracts.bloxchainAccount = bloxchainAccount;
  if (cloneTxHash) {
    addressesJson.deployTxs = { ...(addressesJson.deployTxs ?? {}), bloxchainClone: cloneTxHash };
  }
  fs.writeFileSync(ADDRESSES_PATH, JSON.stringify(addressesJson, null, 2) + '\n');
  upsertEnvVar(AGENTS_ENV_PATH, 'BLOXCHAIN_ACCOUNT_ADDRESS', bloxchainAccount);
  upsertEnvVar(WEB_ENV_PATH, 'NEXT_PUBLIC_BLOXCHAIN_ACCOUNT', bloxchainAccount);

  // 2. Wire bloxchainAccount on DoomBloomDepositGateway and DoomBloomMarketSim
  const gatewayAddr = getAddress(addressesJson.contracts.depositGateway);
  const marketSimAddr = getAddress(addressesJson.contracts.marketSim);

  const currentGatewayBlox = (await publicClient.readContract({
    address: gatewayAddr,
    abi: doomBloomDepositGatewayAbi,
    functionName: 'bloxchainAccount',
  })) as Address;
  if (currentGatewayBlox.toLowerCase() !== bloxchainAccount.toLowerCase()) {
    const hash = await ownerWallet.writeContract({
      account: ownerAccount,
      chain: ownerWallet.chain,
      address: gatewayAddr,
      abi: doomBloomDepositGatewayAbi,
      functionName: 'setBloxchainAccount',
      args: [bloxchainAccount],
    });
    await publicClient.waitForTransactionReceipt({ hash });
    console.log('Wired DoomBloomDepositGateway.setBloxchainAccount tx:', hash);
  }

  const currentSimBlox = (await publicClient.readContract({
    address: marketSimAddr,
    abi: doomBloomMarketSimAbi,
    functionName: 'bloxchainAccount',
  })) as Address;
  if (currentSimBlox.toLowerCase() !== bloxchainAccount.toLowerCase()) {
    const hash = await ownerWallet.writeContract({
      account: ownerAccount,
      chain: ownerWallet.chain,
      address: marketSimAddr,
      abi: doomBloomMarketSimAbi,
      functionName: 'setBloxchainAccount',
      args: [bloxchainAccount],
    });
    await publicClient.waitForTransactionReceipt({ hash });
    console.log('Wired DoomBloomMarketSim.setBloxchainAccount tx:', hash);
  }

  // 3. Configure GuardController schemas + target whitelists
  const { guardController, runtimeRbac, metaTxSigner } = createGovernedAccountClients({
    publicClient,
    walletClient: wardenWallet,
    accountAddress: bloxchainAccount,
    readAs: ownerAccount.address,
  });

  const supportedFunctions = (
    await guardController.getSupportedFunctions(ownerAccount.address)
  ).map((s) => s.toLowerCase());

  const guardActions: GuardConfigAction[] = [];

  for (const spec of DOOMBLOOM_GUARDED_SPECS) {
    const exists = supportedFunctions.includes(spec.selector.toLowerCase());
    if (!exists) {
      guardActions.push({
        actionType: GuardConfigActionType.REGISTER_FUNCTION,
        data: encodeRegisterFunction(
          publicClient,
          official.guardDefinitions,
          spec.signature,
          spec.operationName,
          GUARDED_SUPPORTED_ACTIONS,
        ),
      });
    }

    const existingTargets = exists
      ? (await guardController.getFunctionWhitelistTargets(spec.selector, ownerAccount.address)).map(
          (t) => t.toLowerCase(),
        )
      : [];

    for (const target of spec.targets) {
      if (!existingTargets.includes(target.toLowerCase())) {
        guardActions.push({
          actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
          data: encodeAddTargetToWhitelist(
            publicClient,
            official.guardDefinitions,
            spec.selector,
            target,
          ),
        });
      }
    }
  }

  if (guardActions.length > 0) {
    await submitConfigBatches({
      label: 'GuardController',
      actions: guardActions,
      chunkSize: 5,
      bloxchainAccount,
      ownerAddress: ownerAccount.address,
      ownerPk,
      wardenAddress: wardenAccount.address,
      publicClient,
      guardController,
      metaTxSigner,
      handlerSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR,
      operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH,
      executionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
      encodeBatch: (batch) => guardConfigBatchExecutionParams(publicClient, official.guardDefinitions, batch),
      broadcast: (metaTx) =>
        guardController.guardConfigBatchRequestAndApprove(metaTx, {
          from: wardenAccount.address,
          gas: 35_000_000n,
        }),
    });
  } else {
    console.log('GuardController schemas & whitelists already configured.');
  }

  // 4. Configure RuntimeRBAC roles and function grants
  const supportedRoles = (await runtimeRbac.getSupportedRoles(ownerAccount.address)).map((r) =>
    r.toLowerCase(),
  );
  const roleActions: RoleConfigAction[] = [];

  if (!supportedRoles.includes(TRADER_ROLE_HASH.toLowerCase())) {
    roleActions.push({
      actionType: RoleConfigActionType.CREATE_ROLE,
      data: encodeCreateRole(publicClient, official.rbacDefinitions, TRADER_ROLE_NAME, 5n),
    });
    roleActions.push({
      actionType: RoleConfigActionType.ADD_WALLET,
      data: encodeAddWallet(
        publicClient,
        official.rbacDefinitions,
        TRADER_ROLE_HASH,
        traderAccount.address,
      ),
    });
  } else if (!(await runtimeRbac.hasRole(TRADER_ROLE_HASH, traderAccount.address))) {
    roleActions.push({
      actionType: RoleConfigActionType.ADD_WALLET,
      data: encodeAddWallet(
        publicClient,
        official.rbacDefinitions,
        TRADER_ROLE_HASH,
        traderAccount.address,
      ),
    });
  }

  const existingTraderPerms = supportedRoles.includes(TRADER_ROLE_HASH.toLowerCase())
    ? await runtimeRbac.getActiveRolePermissions(TRADER_ROLE_HASH, ownerAccount.address)
    : [];
  const existingBroadcasterPerms = await runtimeRbac.getActiveRolePermissions(
    BLOXCHAIN_BUILTIN_ROLES.BROADCASTER_ROLE,
    ownerAccount.address,
  );

  const traderHasSelector = new Set(
    existingTraderPerms.map((p: { functionSelector: Hex }) => p.functionSelector.toLowerCase()),
  );
  const broadcasterHasSelector = new Set(
    existingBroadcasterPerms.map((p: { functionSelector: Hex }) => p.functionSelector.toLowerCase()),
  );

  // Grant TRADER_ROLE permission on GuardController's built-in handler selectors
  // (requestAndApproveExecution + executeWithTimeLock) so it can sign meta-txs & initiate guarded requests.
  const traderHandlerGrants: Array<{ selector: Hex; actions: TxAction[] }> = [
    {
      selector: GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE],
    },
    {
      selector: GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR,
      actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST],
    },
  ];
  for (const grant of traderHandlerGrants) {
    if (!traderHasSelector.has(grant.selector.toLowerCase())) {
      const handlerForSelectors = await resolveHandlerForSelectors(guardController, grant.selector);
      roleActions.push({
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, official.rbacDefinitions, TRADER_ROLE_HASH, {
          functionSelector: grant.selector,
          grantedActionsBitmap: Number(createBitmapFromActions(grant.actions)),
          handlerForSelectors,
        }),
      });
    }
  }

  for (const spec of DOOMBLOOM_GUARDED_SPECS) {
    const handlerForSelectors = await resolveHandlerForSelectors(guardController, spec.selector);

    if (!traderHasSelector.has(spec.selector.toLowerCase())) {
      roleActions.push({
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, official.rbacDefinitions, TRADER_ROLE_HASH, {
          functionSelector: spec.selector,
          grantedActionsBitmap: TRADER_ACTIONS_BITMAP,
          handlerForSelectors,
        }),
      });
    }

    if (!broadcasterHasSelector.has(spec.selector.toLowerCase())) {
      roleActions.push({
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(
          publicClient,
          official.rbacDefinitions,
          BLOXCHAIN_BUILTIN_ROLES.BROADCASTER_ROLE,
          {
            functionSelector: spec.selector,
            grantedActionsBitmap: BROADCASTER_ACTIONS_BITMAP,
            handlerForSelectors,
          },
        ),
      });
    }
  }

  if (roleActions.length > 0) {
    await submitConfigBatches({
      label: 'RuntimeRBAC',
      actions: roleActions,
      chunkSize: 5,
      bloxchainAccount,
      ownerAddress: ownerAccount.address,
      ownerPk,
      wardenAddress: wardenAccount.address,
      publicClient,
      guardController,
      metaTxSigner,
      handlerSelector: RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_META_SELECTOR,
      operationType: RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH,
      executionSelector: RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
      encodeBatch: (batch) => roleConfigBatchExecutionParams(publicClient, official.rbacDefinitions, batch),
      broadcast: (metaTx) =>
        runtimeRbac.roleConfigBatchRequestAndApprove(metaTx, {
          from: wardenAccount.address,
          gas: 35_000_000n,
        }),
    });
  } else {
    console.log('RuntimeRBAC roles and grants already configured.');
  }

  // 5. Verify flowReadiness for every guarded flow
  for (const spec of DOOMBLOOM_GUARDED_SPECS) {
    const readiness = await flowReadiness(guardController, {
      selector: spec.selector,
      targets: [...spec.targets],
      accountAddress: bloxchainAccount,
      roles: [
        { role: TRADER_ROLE_HASH, actions: TRADER_ACTIONS },
        { role: BLOXCHAIN_BUILTIN_ROLES.BROADCASTER_ROLE, actions: BROADCASTER_ACTIONS },
      ],
    });
    if (!readiness.open) {
      throw new Error(
        `Flow readiness failed for ${spec.signature} (${spec.selector}):\n${formatFlowReadiness(readiness)}`,
      );
    }
    console.log(`Flow ready: ${spec.signature} (${spec.selector})`);
  }

  console.log('\nBloxchain Phase 2 setup complete:', bloxchainAccount);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
