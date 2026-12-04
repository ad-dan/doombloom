import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { getResolver } from '@ensdomains/ensjs/public';
import { getExpiry, getNameRegistryAddress, getOwner } from '@ensdomains/ensjs/public/v2';
import { encodeRoleBitmap } from '@ensdomains/ensjs/utils/v2';
import {
  createSubname,
  deploySubregistry,
  setParent,
  setRecords,
  setSubregistry,
} from '@ensdomains/ensjs/wallet/v2';
import {
  AGENT_DISPLAY_NAMES,
  AGENT_ROLES,
  ENSIP26_KEYS,
  SEPOLIA_ADDRESSES,
  agentEnsLabel,
  agentSubname,
  ensip25Key,
  type AgentRole,
} from '@doomorbloom/shared';
import { decodeEventLog, getAddress, zeroAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  createEnsPublicClient,
  createEnsWalletClient,
  resolveAllAgentEnsIdentities,
  sepoliaWithEns,
} from '../src/lib/ensv2.js';
import {
  ERC8004_IDENTITY_ABI,
  registerErc8004Agent,
  updateErc8004AgentUri,
} from '../src/lib/erc8004.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../../..');
const AGENTS_ENV_PATH = path.join(ROOT_DIR, 'apps/agents/.env');
const CONTRACTS_ENV_PATH = path.join(ROOT_DIR, 'packages/contracts/.env');
const WEB_ENV_PATH = path.join(ROOT_DIR, 'apps/web/.env.local');
const ADDRESSES_PATH = path.join(ROOT_DIR, 'packages/shared/addresses.json');

dotenv.config({ path: AGENTS_ENV_PATH });
dotenv.config({ path: CONTRACTS_ENV_PATH });
dotenv.config({ path: WEB_ENV_PATH });

const PROXY_DEPLOYED_ABI = [
  {
    type: 'event',
    name: 'ProxyDeployed',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'sender', type: 'address' },
      { indexed: true, name: 'proxyAddress', type: 'address' },
      { indexed: false, name: 'salt', type: 'uint256' },
      { indexed: false, name: 'implementation', type: 'address' },
    ],
  },
] as const;

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

function getAgentEthAddress(role: AgentRole, bloxchainAccount: Address | null): Address {
  if (role === 'trader') return getAddress(SEPOLIA_ADDRESSES.actors.trader);
  if (role === 'warden') return getAddress(SEPOLIA_ADDRESSES.actors.warden);
  return getAddress(bloxchainAccount ?? SEPOLIA_ADDRESSES.actors.deployer);
}

function getAgentDescription(role: AgentRole): string {
  switch (role) {
    case 'scout':
      return 'Seekoor — Polymarket Gamma scanner & Doom/Bloom conviction mapper (x402 enabled)';
    case 'critic':
      return 'Doomoor — Adversarial risk, liquidity, and polarity auditor';
    case 'trader':
      return 'Tradoor — Sepolia Uniswap Trading API & Bloxchain MetaTransaction signer';
    case 'warden':
      return 'Watchoor — Bloxchain BROADCASTER_ROLE executor, P&L tracker & ERC-8004 oracle';
  }
}

async function main() {
  const rpcUrl = requireEnv('SEPOLIA_RPC_URL');
  const ownerPk = requireEnv('DEPLOYER_PRIVATE_KEY') as Hex;
  const domain = (process.env.ENS_DOMAIN?.trim() || SEPOLIA_ADDRESSES.ensv2.domain).toLowerCase();
  const parentLabel = domain.split('.')[0];
  const railwayUrl = (
    process.env.RAILWAY_PUBLIC_URL?.trim() ||
    process.env.NEXT_PUBLIC_RAILWAY_API_URL?.trim() ||
    'https://doomorbloom-agents.up.railway.app'
  ).replace(/\/+$/, '');

  const ownerAccount = privateKeyToAccount(ownerPk);
  const publicClient = createEnsPublicClient(rpcUrl);
  const walletClient = createEnsWalletClient(rpcUrl, ownerPk);

  const addressesJson = JSON.parse(fs.readFileSync(ADDRESSES_PATH, 'utf8'));
  const bloxchainAccount: Address | null = addressesJson.contracts?.bloxchainAccount
    ? getAddress(addressesJson.contracts.bloxchainAccount)
    : null;

  const ethRegistry = getAddress(sepoliaWithEns.contracts.ensRegistry.address);
  const verifiableFactory = getAddress(sepoliaWithEns.contracts.ensVerifiableFactory.address);
  const userRegistryImpl = getAddress(sepoliaWithEns.contracts.ensUserRegistryImpl.address);

  const [parentOwner, parentResolver, parentExpiry] = await Promise.all([
    getOwner(publicClient, { name: domain }),
    getResolver(publicClient, { name: domain }),
    getExpiry(publicClient, { name: domain }),
  ]);

  if (parentOwner.toLowerCase() !== ownerAccount.address.toLowerCase()) {
    throw new Error(
      `Parent domain ${domain} is owned by ${parentOwner}, expected DEPLOYER ${ownerAccount.address}`,
    );
  }
  if (!parentResolver || parentResolver === zeroAddress) {
    throw new Error(`Parent domain ${domain} has no resolver set`);
  }
  console.log(`Parent ${domain} verified:`, {
    owner: parentOwner,
    resolver: parentResolver,
    expiry: parentExpiry.toString(),
  });

  // 1. Deploy or reuse ENSv2 subregistry under doombloom.eth
  let subregistryAddr = await getNameRegistryAddress(publicClient, {
    registryAddress: ethRegistry,
    label: parentLabel,
  });

  if (subregistryAddr === zeroAddress) {
    console.log('Deploying ENSv2 subregistry via VerifiableFactory...');
    const deployHash = await deploySubregistry(walletClient, {
      factoryAddress: verifiableFactory,
      implAddress: userRegistryImpl,
      adminAddress: ownerAccount.address,
    });
    const deployReceipt = await publicClient.waitForTransactionReceipt({ hash: deployHash });
    if (deployReceipt.status !== 'success') {
      throw new Error(`deploySubregistry reverted: ${deployHash}`);
    }

    for (const log of deployReceipt.logs) {
      if (log.address.toLowerCase() !== verifiableFactory.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({
          abi: PROXY_DEPLOYED_ABI,
          data: log.data,
          topics: log.topics,
        });
        if (decoded.eventName === 'ProxyDeployed') {
          subregistryAddr = getAddress(decoded.args.proxyAddress);
          break;
        }
      } catch {
        // skip unrelated logs
      }
    }
    if (subregistryAddr === zeroAddress) {
      throw new Error(`Could not extract ProxyDeployed address from ${deployHash}`);
    }
    console.log('Deployed subregistry:', subregistryAddr, 'tx:', deployHash);
    addressesJson.deployTxs = {
      ...(addressesJson.deployTxs ?? {}),
      ensSubregistryDeploy: deployHash,
    };

    const setSubHash = await setSubregistry(walletClient, {
      registryAddress: ethRegistry,
      label: parentLabel,
      subregistryAddress: subregistryAddr,
    });
    await publicClient.waitForTransactionReceipt({ hash: setSubHash });
    console.log('Attached subregistry on ETHRegistry tx:', setSubHash);

    const setParentHash = await setParent(walletClient, {
      registryAddress: subregistryAddr,
      parentRegistryAddress: ethRegistry,
      label: parentLabel,
    });
    await publicClient.waitForTransactionReceipt({ hash: setParentHash });
    console.log('Set canonical parent on subregistry tx:', setParentHash);

    addressesJson.deployTxs.ensSetSubregistry = setSubHash;
    addressesJson.deployTxs.ensSetParent = setParentHash;
  } else {
    console.log('Reusing existing ENSv2 subregistry:', subregistryAddr);
  }

  addressesJson.ensv2.subregistry = subregistryAddr;
  addressesJson.ensv2.domain = domain;
  fs.writeFileSync(ADDRESSES_PATH, JSON.stringify(addressesJson, null, 2) + '\n');

  // 2. Mint ERC-8004 agentIds + create subnames + set ENSIP-25/26 records
  const subnameRoleBitmap = encodeRoleBitmap([
    'ROLE_SET_RESOLVER',
    'ROLE_SET_RESOLVER_ADMIN',
    'ROLE_SET_SUBREGISTRY',
    'ROLE_RENEW',
  ]);

  const defaultExpiry = BigInt(Math.floor(Date.now() / 1000)) + 31_536_000n;
  const subnameExpiry = parentExpiry > 0n && parentExpiry < defaultExpiry ? parentExpiry : defaultExpiry;

  for (const role of AGENT_ROLES) {
    const label = agentEnsLabel(role);
    const fullName = agentSubname(role, domain);
    const agentURI = `${railwayUrl}/agents/${role}.json`;

    // 2a. ERC-8004 Identity Registry mint or update
    let agentIdStr: string | null = addressesJson.erc8004?.agentIds?.[role] ?? null;
    if (agentIdStr) {
      const existingUri = (await publicClient.readContract({
        address: getAddress(SEPOLIA_ADDRESSES.erc8004.identityRegistry),
        abi: ERC8004_IDENTITY_ABI,
        functionName: 'tokenURI',
        args: [BigInt(agentIdStr)],
      })) as string;
      if (existingUri !== agentURI) {
        const uriHash = await updateErc8004AgentUri(
          publicClient,
          walletClient,
          ownerPk,
          BigInt(agentIdStr),
          agentURI,
        );
        console.log(`Updated ERC-8004 agentURI for ${role} (#${agentIdStr}) tx:`, uriHash);
      } else {
        console.log(`Reusing ERC-8004 agentId for ${role}: #${agentIdStr}`);
      }
    } else {
      const { agentId, txHash } = await registerErc8004Agent(
        publicClient,
        walletClient,
        ownerPk,
        agentURI,
      );
      agentIdStr = agentId.toString();
      addressesJson.erc8004.agentIds[role] = agentIdStr;
      addressesJson.deployTxs[`erc8004Mint_${role}`] = txHash;
      fs.writeFileSync(ADDRESSES_PATH, JSON.stringify(addressesJson, null, 2) + '\n');
      console.log(`Minted ERC-8004 agentId for ${role} (${fullName}): #${agentIdStr} tx:`, txHash);
    }

    // 2b. Create ENSv2 subname if not already registered
    const existingSubOwner = await getOwner(publicClient, { name: fullName });
    if (existingSubOwner === zeroAddress) {
      const createHash = await createSubname(walletClient, {
        registryAddress: subregistryAddr,
        label,
        owner: ownerAccount.address,
        subregistryAddress: zeroAddress,
        resolverAddress: parentResolver,
        roleBitmap: subnameRoleBitmap,
        expires: subnameExpiry,
      });
      const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createHash });
      if (createReceipt.status !== 'success') {
        throw new Error(`createSubname failed for ${fullName}: ${createHash}`);
      }
      addressesJson.deployTxs[`ensCreate_${label}`] = createHash;
      console.log(`Created ENSv2 subname ${fullName} tx:`, createHash);
    } else {
      console.log(`ENSv2 subname ${fullName} already registered (owner ${existingSubOwner})`);
    }

    // 2c. Set ETH address + ENSIP-25 + ENSIP-26 records on PermissionedResolver
    const texts: Array<{ key: string; value: string }> = [
      { key: ensip25Key(agentIdStr), value: '1' },
      { key: ENSIP26_KEYS.a2a, value: `${railwayUrl}/a2a/${role}` },
      { key: ENSIP26_KEYS.mcp, value: `${railwayUrl}/mcp/${role}` },
      { key: ENSIP26_KEYS.context, value: agentURI },
      { key: 'name', value: AGENT_DISPLAY_NAMES[role] },
      { key: 'description', value: getAgentDescription(role) },
    ];
    if (role === 'scout') {
      texts.push({ key: ENSIP26_KEYS.x402, value: `${railwayUrl}/api/x402/thesis` });
    }

    const setRecHash = await setRecords(walletClient, {
      name: fullName,
      resolverAddress: parentResolver,
      coins: [{ coin: 'ETH', value: getAgentEthAddress(role, bloxchainAccount) }],
      texts,
    });
    const setRecReceipt = await publicClient.waitForTransactionReceipt({ hash: setRecHash });
    if (setRecReceipt.status !== 'success') {
      throw new Error(`setRecords failed for ${fullName}: ${setRecHash}`);
    }
    addressesJson.deployTxs[`ensSetRecords_${label}`] = setRecHash;
    fs.writeFileSync(ADDRESSES_PATH, JSON.stringify(addressesJson, null, 2) + '\n');
    console.log(`Set ENSIP-25/26 records for ${fullName} tx:`, setRecHash);
  }

  // 3. Verify live ENSv2 resolution for all 4 agents
  const resolved = await resolveAllAgentEnsIdentities(
    publicClient,
    addressesJson.erc8004.agentIds,
  );
  console.log('\nLive Sepolia ENSv2 + ERC-8004 resolution:');
  console.log(JSON.stringify(resolved, null, 2));

  for (const item of resolved) {
    if (!item.ethAddress || item.ensip25Value !== '1' || !item.endpoints.a2a) {
      throw new Error(`Verification failed for ${item.subname}: ${JSON.stringify(item)}`);
    }
  }

  console.log('\nPhase 3 complete!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
