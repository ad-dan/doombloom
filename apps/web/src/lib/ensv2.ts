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
import type { Address } from 'viem';
import { createBrowserEnsClient } from './wagmi';

export interface LiveEnsAgentRecord {
  role: AgentRole;
  displayName: string;
  subname: string;
  owner: Address;
  resolverAddress: Address;
  ethAddress: Address | null;
  agentId: string | null;
  ensip25Key: string | null;
  ensip25Value: string | null;
  nameText: string | null;
  descriptionText: string | null;
  endpoints: {
    a2a: string | null;
    mcp: string | null;
    x402: string | null;
    context: string | null;
  };
  resolvedAtIso: string;
}

export interface LiveEnsResolutionBundle {
  domain: string;
  subregistryAddress: Address;
  universalResolverV2: Address;
  agents: LiveEnsAgentRecord[];
}

export async function resolveAllAgentsLive(): Promise<LiveEnsResolutionBundle> {
  const client = createBrowserEnsClient();
  const domain = process.env.NEXT_PUBLIC_ENS_DOMAIN?.trim() || SEPOLIA_ADDRESSES.ensv2.domain;
  const parentLabel = domain.split('.')[0];

  const subregistryAddress = await getNameRegistryAddress(client, {
    registryAddress: SEPOLIA_ADDRESSES.ensv2.ethRegistry,
    label: parentLabel,
  });

  const agents = await Promise.all(
    AGENT_ROLES.map(async (role): Promise<LiveEnsAgentRecord> => {
      const subname = agentSubname(role, domain);
      const agentId = SEPOLIA_ADDRESSES.erc8004.agentIds[role] ?? null;
      const regKey = agentId ? ensip25Key(agentId) : null;

      const textKeys: string[] = [
        ENSIP26_KEYS.a2a,
        ENSIP26_KEYS.mcp,
        ENSIP26_KEYS.x402,
        ENSIP26_KEYS.context,
        'name',
        'description',
      ];
      if (regKey) textKeys.push(regKey);

      const [owner, resolverAddr, records] = await Promise.all([
        getOwner(client, { name: subname }),
        getResolver(client, { name: subname }),
        getRecords(client, {
          name: subname,
          coins: ['ETH'],
          texts: textKeys,
        }),
      ]);

      const textMap = new Map(records.texts.map((t) => [t.key, t.value]));
      const ethCoin = records.coins.find(
        (c) => c.coinType === 60 || c.symbol.toLowerCase() === 'eth',
      );

      return {
        role,
        displayName: AGENT_DISPLAY_NAMES[role],
        subname,
        owner,
        resolverAddress: (records.resolverAddress ??
          resolverAddr ??
          '0x0000000000000000000000000000000000000000') as Address,
        ethAddress: (ethCoin?.value as Address | undefined) ?? null,
        agentId,
        ensip25Key: regKey,
        ensip25Value: regKey ? (textMap.get(regKey) ?? null) : null,
        nameText: textMap.get('name') ?? null,
        descriptionText: textMap.get('description') ?? null,
        endpoints: {
          a2a: textMap.get(ENSIP26_KEYS.a2a) ?? null,
          mcp: textMap.get(ENSIP26_KEYS.mcp) ?? null,
          x402: textMap.get(ENSIP26_KEYS.x402) ?? null,
          context: textMap.get(ENSIP26_KEYS.context) ?? null,
        },
        resolvedAtIso: new Date().toISOString(),
      };
    }),
  );

  return {
    domain,
    subregistryAddress,
    universalResolverV2: SEPOLIA_ADDRESSES.ensv2.universalResolverV2,
    agents,
  };
}
