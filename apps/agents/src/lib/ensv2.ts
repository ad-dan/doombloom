import { addEnsContracts } from '@ensdomains/ensjs';
import { getRecords, getResolver } from '@ensdomains/ensjs/public';
import { getNameRegistryAddress, getOwner } from '@ensdomains/ensjs/public/v2';
import {
  AGENT_DISPLAY_NAMES,
  AGENT_ROLES,
  ENSIP26_KEYS,
  SEPOLIA_ADDRESSES,
  agentSubname,
  ensip25Key,
  type AgentRole,
} from '@doomorbloom/shared';
import { createPublicClient, createWalletClient, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

export const sepoliaWithEns = addEnsContracts(sepolia);

export function createEnsPublicClient(rpcUrl: string) {
  return createPublicClient({
    chain: sepoliaWithEns,
    transport: http(rpcUrl),
  });
}

export function createEnsWalletClient(rpcUrl: string, privateKey: Hex) {
  return createWalletClient({
    account: privateKeyToAccount(privateKey),
    chain: sepoliaWithEns,
    transport: http(rpcUrl),
  });
}

export interface ResolvedAgentIdentity {
  role: AgentRole;
  displayName: string;
  subname: string;
  owner: Address;
  resolverAddress: Address;
  ethAddress: Address | null;
  agentId: string | null;
  ensip25Key: string | null;
  ensip25Value: string | null;
  endpoints: {
    a2a: string | null;
    mcp: string | null;
    x402: string | null;
    context: string | null;
  };
}

/**
 * Resolves live ENSv2 records (ETH address, ENSIP-25 registration flag, and ENSIP-26 endpoints)
 * for one DoomOrBloom agent subname via `@ensdomains/ensjs` on Sepolia.
 */
export async function resolveAgentEnsIdentity(
  publicClient: ReturnType<typeof createEnsPublicClient>,
  role: AgentRole,
  agentId?: string | null,
): Promise<ResolvedAgentIdentity> {
  const subname = agentSubname(role);
  const resolvedAgentId = agentId ?? SEPOLIA_ADDRESSES.erc8004.agentIds[role] ?? null;
  const registrationKey = resolvedAgentId ? ensip25Key(resolvedAgentId) : null;

  const textKeys: string[] = [
    ENSIP26_KEYS.a2a,
    ENSIP26_KEYS.mcp,
    ENSIP26_KEYS.x402,
    ENSIP26_KEYS.context,
  ];
  if (registrationKey) {
    textKeys.push(registrationKey);
  }

  const [owner, resolverAddr, records] = await Promise.all([
    getOwner(publicClient, { name: subname }),
    getResolver(publicClient, { name: subname }),
    getRecords(publicClient, {
      name: subname,
      coins: ['ETH'],
      texts: textKeys,
    }),
  ]);

  const textMap = new Map(records.texts.map((t) => [t.key, t.value]));
  const ethCoin = records.coins.find((c) => c.coinType === 60 || c.symbol.toLowerCase() === 'eth');

  return {
    role,
    displayName: AGENT_DISPLAY_NAMES[role],
    subname,
    owner,
    resolverAddress: (records.resolverAddress ?? resolverAddr ?? '0x0000000000000000000000000000000000000000') as Address,
    ethAddress: (ethCoin?.value as Address | undefined) ?? null,
    agentId: resolvedAgentId,
    ensip25Key: registrationKey,
    ensip25Value: registrationKey ? (textMap.get(registrationKey) ?? null) : null,
    endpoints: {
      a2a: textMap.get(ENSIP26_KEYS.a2a) ?? null,
      mcp: textMap.get(ENSIP26_KEYS.mcp) ?? null,
      x402: textMap.get(ENSIP26_KEYS.x402) ?? null,
      context: textMap.get(ENSIP26_KEYS.context) ?? null,
    },
  };
}

/**
 * Resolves all 4 DoomOrBloom agent identities (`seekoor`, `doomoor`, `tradoor`, `watchoor`).
 */
export async function resolveAllAgentEnsIdentities(
  publicClient: ReturnType<typeof createEnsPublicClient>,
  agentIds?: Partial<Record<AgentRole, string | null>>,
): Promise<ResolvedAgentIdentity[]> {
  return Promise.all(
    AGENT_ROLES.map((role) => resolveAgentEnsIdentity(publicClient, role, agentIds?.[role])),
  );
}

export async function getSubregistryForDomain(
  publicClient: ReturnType<typeof createEnsPublicClient>,
  domain = SEPOLIA_ADDRESSES.ensv2.domain,
): Promise<Address> {
  const label = domain.split('.')[0];
  return getNameRegistryAddress(publicClient, {
    registryAddress: SEPOLIA_ADDRESSES.ensv2.ethRegistry,
    label,
  });
}
