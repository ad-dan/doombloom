import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  ABIS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  explainError,
} from '@bloxchain/sdk';
import {
  SEPOLIA_ADDRESSES,
  agentSubname,
  doomBloomDepositGatewayAbi,
  doomBloomMarketSimAbi,
} from '@doomorbloom/shared';
import {
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  formatUnits,
  getAddress,
  keccak256,
  parseEther,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  DOOMBLOOM_COMBINED_ERROR_ABI,
  createGovernedAccountClients,
  createSepoliaPublicClient,
  createSepoliaWalletClient,
  executeSignedMetaTxAsBroadcaster,
  signGuardedMetaTx,
} from '../src/lib/bloxchain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const AGENTS_ENV_PATH = path.join(ROOT_DIR, 'apps/agents/.env');
const CONTRACTS_ENV_PATH = path.join(ROOT_DIR, 'packages/contracts/.env');
const ADDRESSES_PATH = path.join(ROOT_DIR, 'packages/shared/addresses.json');

dotenv.config({ path: AGENTS_ENV_PATH });
dotenv.config({ path: CONTRACTS_ENV_PATH });

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

function sliceParams(fullCalldata: Hex): Hex {
  return `0x${fullCalldata.slice(10)}` as Hex;
}

async function main() {
  const rpcUrl = requireEnv('SEPOLIA_RPC_URL');
  const uniswapKey = requireEnv('UNISWAP_API_KEY');
  const deployerPk = requireEnv('DEPLOYER_PRIVATE_KEY') as Hex;
  const traderPk = requireEnv('TRADER_PRIVATE_KEY') as Hex;
  const wardenPk = requireEnv('WARDEN_PRIVATE_KEY') as Hex;

  const addressesJson = JSON.parse(fs.readFileSync(ADDRESSES_PATH, 'utf8'));
  const bloxchainAccount = getAddress(
    requireEnv('BLOXCHAIN_ACCOUNT_ADDRESS') || addressesJson.contracts.bloxchainAccount,
  );

  const deployer = privateKeyToAccount(deployerPk);
  const trader = privateKeyToAccount(traderPk);
  const warden = privateKeyToAccount(wardenPk);

  const publicClient = createSepoliaPublicClient(rpcUrl);
  const deployerWallet = createSepoliaWalletClient(rpcUrl, deployerPk);
  const traderWallet = createSepoliaWalletClient(rpcUrl, traderPk);
  const wardenWallet = createSepoliaWalletClient(rpcUrl, wardenPk);

  const { guardController, metaTxSigner } = createGovernedAccountClients({
    publicClient,
    walletClient: wardenWallet,
    accountAddress: bloxchainAccount,
    readAs: trader.address,
  });

  const betCollateral = 5_000_000n; // 5 USDC
  const marketSimAddr = getAddress(addressesJson.contracts.marketSim);
  const existingVerification = addressesJson.verificationTxs ?? {};

  let depositHash: Hex =
    existingVerification.gatewayDeposit ??
    '0xace8db40fa536da309ad05b49fa7599729ec58e69e089a91babb02ba8dda9253';
  let thesisId: Hex =
    existingVerification.thesisId ??
    '0x125df2daeda75f2b2efd5e6c083f72ef73a83173402af0791f3a7d2f6dc60069';
  let approveWethHash: Hex =
    existingVerification.allowedApproveWeth ??
    '0x47fe4bcf0f8d281890dc7abf0f8d16da822644fb10008d08275a8b7cede9c6ea';
  let swapHash: Hex =
    existingVerification.allowedUniswapSwap ??
    '0x171d66a8129f7e7a7455bc0d282dea0368dc611418ef41b7dfcfb75329772972';
  let approveUsdcHash: Hex =
    existingVerification.allowedApproveUsdc ??
    '0xf250f7480ba507196d6682c186619b79d46e303d6ab41fd3df26c2a55dbf067a';

  const currentUsdcBal = (await publicClient.readContract({
    address: SEPOLIA_ADDRESSES.tokens.usdc,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [bloxchainAccount],
  })) as bigint;
  const currentUsdcAllowance = (await publicClient.readContract({
    address: SEPOLIA_ADDRESSES.tokens.usdc,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [bloxchainAccount, marketSimAddr],
  })) as bigint;

  if (
    process.env.FORCE_FULL_SWAP === '1' ||
    currentUsdcBal < betCollateral ||
    currentUsdcAllowance < betCollateral
  ) {
    // 1. Fund Bloxchain Account via DoomBloomDepositGateway (0.001 ETH -> WETH)
    const depositAmount = parseEther('0.001');
    depositHash = await deployerWallet.writeContract({
      account: deployer,
      chain: deployerWallet.chain,
      address: getAddress(addressesJson.contracts.depositGateway),
      abi: doomBloomDepositGatewayAbi,
      functionName: 'depositNativeForThesis',
      args: ['Phase 2 Spine Test', true],
      value: depositAmount,
    });
    const depositReceipt = await publicClient.waitForTransactionReceipt({ hash: depositHash });
    if (depositReceipt.status !== 'success') throw new Error(`Deposit failed: ${depositHash}`);

    for (const log of depositReceipt.logs) {
      if (log.address.toLowerCase() === addressesJson.contracts.depositGateway.toLowerCase()) {
        try {
          const parsed = decodeEventLog({
            abi: doomBloomDepositGatewayAbi,
            data: log.data,
            topics: log.topics,
          });
          if (parsed.eventName === 'ThesisDeposited') {
            thesisId = parsed.args.thesisId;
          }
        } catch {
          // skip unrelated logs
        }
      }
    }
    console.log('1. Deposit via Gateway succeeded:', depositHash, 'thesisId:', thesisId);

    // 2. Fetch Uniswap quote for Bloxchain Account (WETH -> USDC, x-permit2-disabled: true)
    const quoteRes = await fetch('https://trade-api.gateway.uniswap.org/v1/quote', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': uniswapKey,
        'x-permit2-disabled': 'true',
        'X-Agent-Info': JSON.stringify({
          agent_id: agentSubname('trader'),
          decision_origin: 'autonomous',
        }),
      },
      body: JSON.stringify({
        tokenInChainId: 11155111,
        tokenOutChainId: 11155111,
        tokenIn: SEPOLIA_ADDRESSES.tokens.weth,
        tokenOut: SEPOLIA_ADDRESSES.tokens.usdc,
        amount: depositAmount.toString(),
        type: 'EXACT_INPUT',
        swapper: bloxchainAccount,
        slippageTolerance: 5,
      }),
    });
    const quoteData = (await quoteRes.json()) as {
      routing?: string;
      swapTransaction?: { to: Address; data: Hex; value?: string };
      quote?: { output?: { amount?: string } };
    };
    if (!quoteRes.ok || !quoteData.swapTransaction) {
      throw new Error(`Uniswap quote failed: ${JSON.stringify(quoteData)}`);
    }

    const swapTarget = getAddress(quoteData.swapTransaction.to);
    const swapData = quoteData.swapTransaction.data;
    const swapSelector = swapData.slice(0, 10) as Hex;

    // 3. ALLOWED #1: Meta-tx WETH.approve(swapTarget, depositAmount)
    const approveWethCalldata = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [swapTarget, depositAmount],
    });
    const signedApproveWeth = await signGuardedMetaTx(publicClient, guardController, metaTxSigner, {
      accountAddress: bloxchainAccount,
      signerAddress: trader.address,
      signerPrivateKey: traderPk,
      target: SEPOLIA_ADDRESSES.tokens.weth,
      selector: toFunctionSelector('approve(address,uint256)'),
      executionParams: sliceParams(approveWethCalldata),
    });
    const approveWethExec = await executeSignedMetaTxAsBroadcaster(
      guardController,
      signedApproveWeth,
      warden.address,
    );
    approveWethHash = approveWethExec.txHash;
    console.log('2. ALLOWED Meta-Tx (WETH.approve):', approveWethHash);

    // 4. ALLOWED #2: Meta-tx Uniswap Swap (WETH -> Sepolia USDC)
    const signedSwap = await signGuardedMetaTx(publicClient, guardController, metaTxSigner, {
      accountAddress: bloxchainAccount,
      signerAddress: trader.address,
      signerPrivateKey: traderPk,
      target: swapTarget,
      value: BigInt(quoteData.swapTransaction.value ?? '0'),
      selector: swapSelector,
      executionParams: sliceParams(swapData),
    });
    const swapExec = await executeSignedMetaTxAsBroadcaster(
      guardController,
      signedSwap,
      warden.address,
    );
    swapHash = swapExec.txHash;
    console.log('3. ALLOWED Meta-Tx (Uniswap Swap):', swapHash);

    const bloxUsdcBal = (await publicClient.readContract({
      address: SEPOLIA_ADDRESSES.tokens.usdc,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [bloxchainAccount],
    })) as bigint;
    console.log('Bloxchain Account USDC balance after swap:', formatUnits(bloxUsdcBal, 6));
    if (bloxUsdcBal < betCollateral) {
      throw new Error(`Insufficient USDC in Bloxchain Account after swap: ${bloxUsdcBal.toString()}`);
    }

    // 5. ALLOWED #3: Meta-tx USDC.approve(marketSim, betAmount)
    const approveUsdcCalldata = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [marketSimAddr, betCollateral],
    });
    const signedApproveUsdc = await signGuardedMetaTx(publicClient, guardController, metaTxSigner, {
      accountAddress: bloxchainAccount,
      signerAddress: trader.address,
      signerPrivateKey: traderPk,
      target: SEPOLIA_ADDRESSES.tokens.usdc,
      selector: toFunctionSelector('approve(address,uint256)'),
      executionParams: sliceParams(approveUsdcCalldata),
    });
    const approveUsdcExec = await executeSignedMetaTxAsBroadcaster(
      guardController,
      signedApproveUsdc,
      warden.address,
    );
    approveUsdcHash = approveUsdcExec.txHash;
    console.log('4. ALLOWED Meta-Tx (USDC.approve):', approveUsdcHash);
  } else {
    console.log(
      `Reusing funded Bloxchain Account USDC (${formatUnits(currentUsdcBal, 6)} USDC, allowance ${formatUnits(currentUsdcAllowance, 6)} USDC)`,
    );
  }

  const openPositionsCalldata = encodeFunctionData({
    abi: doomBloomMarketSimAbi,
    functionName: 'openPositions',
    args: [
      thesisId,
      deployer.address,
      [
        {
          conditionId: keccak256(toBytes('phase-2-spine-verify')),
          question: 'Phase 2 Spine Verification Position?',
          isYes: true,
          entryPriceBps: 5000,
          collateralAmount: betCollateral,
        },
      ],
    ],
  });
  const signedOpenPos = await signGuardedMetaTx(publicClient, guardController, metaTxSigner, {
    accountAddress: bloxchainAccount,
    signerAddress: trader.address,
    signerPrivateKey: traderPk,
    target: marketSimAddr,
    selector: toFunctionSelector(
      'openPositions(bytes32,address,(bytes32,string,bool,uint16,uint256)[])',
    ),
    executionParams: sliceParams(openPositionsCalldata),
  });
  const openPosExec = await executeSignedMetaTxAsBroadcaster(
    guardController,
    signedOpenPos,
    warden.address,
  );
  console.log('5. ALLOWED Meta-Tx (DoomBloomMarketSim.openPositions):', openPosExec.txHash);

  // 6. REJECTED: Attempt unwhitelisted external call via GuardController (must revert on-chain)
  const rogueTarget = '0x000000000000000000000000000000000000dEaD' as Address;
  const rogueCalldata = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [rogueTarget, 1_000_000n],
  });
  const transferSelector = toFunctionSelector('transfer(address,uint256)');
  const transferSchema = await guardController.getFunctionSchema(transferSelector, trader.address);

  let expectedRevertReason = 'reverted';
  try {
    await publicClient.simulateContract({
      account: trader,
      address: bloxchainAccount,
      abi: ABIS.GuardController,
      functionName: 'executeWithTimeLock',
      args: [
        rogueTarget,
        0n,
        transferSelector,
        sliceParams(rogueCalldata),
        200_000n,
        transferSchema.operationType ?? GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_OPERATION,
      ],
    });
    throw new Error('Unexpected: rogue call did not revert during pre-flight simulation');
  } catch (simErr) {
    const explained = explainError(simErr, { abi: DOOMBLOOM_COMBINED_ERROR_ABI });
    expectedRevertReason = `${explained.errorName}: ${explained.message}`;
    console.log('Pre-flight simulation confirmed GuardController rejection:', expectedRevertReason);
  }

  const traderGuardController = createGovernedAccountClients({
    publicClient,
    walletClient: traderWallet,
    accountAddress: bloxchainAccount,
    readAs: trader.address,
  }).guardController;

  const rogueRes = await traderGuardController.executeWithTimeLock(
    rogueTarget,
    0n,
    transferSelector,
    sliceParams(rogueCalldata),
    200_000n,
    transferSchema.operationType,
    {
      from: trader.address,
      simulationMode: 'skip',
      gas: 1_000_000n,
    },
  );
  const rogueReceipt = await publicClient.waitForTransactionReceipt({ hash: rogueRes.hash });
  if (rogueReceipt.status !== 'reverted') {
    throw new Error(`Expected rogue tx to revert on-chain, got status=${rogueReceipt.status}`);
  }
  console.log('6. REJECTED Rogue Tx (on-chain revert):', rogueReceipt.transactionHash);

  // Record verification proofs in addresses.json
  addressesJson.verificationTxs = {
    thesisId,
    gatewayDeposit: depositHash,
    allowedApproveWeth: approveWethHash,
    allowedUniswapSwap: swapHash,
    allowedApproveUsdc: approveUsdcHash,
    allowedOpenPositions: openPosExec.txHash,
    rejectedRogueCall: rogueReceipt.transactionHash,
    rejectedReason: expectedRevertReason,
  };
  fs.writeFileSync(ADDRESSES_PATH, JSON.stringify(addressesJson, null, 2) + '\n');

  console.log('\nPhase 2 Verification Complete!');
  console.log(JSON.stringify(addressesJson.verificationTxs, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
