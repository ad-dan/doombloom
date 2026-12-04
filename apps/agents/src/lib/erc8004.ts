import { SEPOLIA_ADDRESSES, type AgentRole } from '@doomorbloom/shared';
import {
  decodeEventLog,
  getAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const ERC8004_IDENTITY_ABI = [
  {
    type: 'function',
    name: 'register',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'agentURI', type: 'string' }],
    outputs: [{ name: 'agentId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'setAgentURI',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'agentId', type: 'uint256' },
      { name: 'newURI', type: 'string' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'tokenURI',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'ownerOf',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'event',
    name: 'Registered',
    anonymous: false,
    inputs: [
      { name: 'agentId', type: 'uint256', indexed: true },
      { name: 'agentURI', type: 'string', indexed: false },
      { name: 'owner', type: 'address', indexed: true },
    ],
  },
  {
    type: 'event',
    name: 'Transfer',
    anonymous: false,
    inputs: [
      { name: 'from', type: 'address', indexed: true },
      { name: 'to', type: 'address', indexed: true },
      { name: 'tokenId', type: 'uint256', indexed: true },
    ],
  },
] as const;

export const ERC8004_REPUTATION_ABI = [
  {
    type: 'function',
    name: 'giveFeedback',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'agentId', type: 'uint256' },
      { name: 'value', type: 'int128' },
      { name: 'valueDecimals', type: 'uint8' },
      { name: 'tag1', type: 'string' },
      { name: 'tag2', type: 'string' },
      { name: 'endpoint', type: 'string' },
      { name: 'feedbackURI', type: 'string' },
      { name: 'feedbackHash', type: 'bytes32' },
    ],
    outputs: [],
  },
] as const;

export function extractAgentIdFromReceipt(receipt: TransactionReceipt): bigint {
  const registry = SEPOLIA_ADDRESSES.erc8004.identityRegistry.toLowerCase();
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== registry) continue;
    try {
      const decoded = decodeEventLog({
        abi: ERC8004_IDENTITY_ABI,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName === 'Registered') {
        return decoded.args.agentId;
      }
      if (decoded.eventName === 'Transfer' && decoded.args.from === '0x0000000000000000000000000000000000000000') {
        return decoded.args.tokenId;
      }
    } catch {
      // skip unrelated logs
    }
  }
  throw new Error(`Could not extract minted agentId from ERC-8004 receipt ${receipt.transactionHash}`);
}

/**
 * Registers a new agent NFT on the ERC-8004 Identity Registry and returns `{ agentId, txHash }`.
 */
export async function registerErc8004Agent(
  publicClient: PublicClient,
  walletClient: WalletClient,
  ownerPrivateKey: Hex,
  agentURI: string,
): Promise<{ agentId: bigint; txHash: Hex }> {
  const account = privateKeyToAccount(ownerPrivateKey);
  const hash = await walletClient.writeContract({
    account,
    chain: walletClient.chain,
    address: getAddress(SEPOLIA_ADDRESSES.erc8004.identityRegistry),
    abi: ERC8004_IDENTITY_ABI,
    functionName: 'register',
    args: [agentURI],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') {
    throw new Error(`ERC-8004 register reverted: ${hash}`);
  }
  return {
    agentId: extractAgentIdFromReceipt(receipt),
    txHash: hash,
  };
}

/**
 * Updates `agentURI` for an existing ERC-8004 agent NFT if needed.
 */
export async function updateErc8004AgentUri(
  publicClient: PublicClient,
  walletClient: WalletClient,
  ownerPrivateKey: Hex,
  agentId: bigint,
  newURI: string,
): Promise<Hex> {
  const account = privateKeyToAccount(ownerPrivateKey);
  const hash = await walletClient.writeContract({
    account,
    chain: walletClient.chain,
    address: getAddress(SEPOLIA_ADDRESSES.erc8004.identityRegistry),
    abi: ERC8004_IDENTITY_ABI,
    functionName: 'setAgentURI',
    args: [agentId, newURI],
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') {
    throw new Error(`ERC-8004 setAgentURI reverted: ${hash}`);
  }
  return hash;
}

/**
 * Submits post-settlement performance feedback to the ERC-8004 Reputation Registry.
 */
export async function submitErc8004ReputationFeedback(params: {
  publicClient: PublicClient;
  walletClient: WalletClient;
  signerPrivateKey: Hex;
  agentId: bigint;
  score: bigint; // e.g., 100 for WON, 0 or -50 for LOST
  tag1: string;
  tag2: string;
  endpoint?: string;
  feedbackURI?: string;
}): Promise<Hex> {
  const account = privateKeyToAccount(params.signerPrivateKey);
  const hash = await params.walletClient.writeContract({
    account,
    chain: params.walletClient.chain,
    address: getAddress(SEPOLIA_ADDRESSES.erc8004.reputationRegistry),
    abi: ERC8004_REPUTATION_ABI,
    functionName: 'giveFeedback',
    args: [
      params.agentId,
      params.score,
      0,
      params.tag1,
      params.tag2,
      params.endpoint ?? '',
      params.feedbackURI ?? '',
      zeroHash,
    ],
  });
  const receipt = await params.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') {
    throw new Error(`ERC-8004 giveFeedback reverted: ${hash}`);
  }
  return hash;
}

export function buildAgentCardJson(params: {
  role: AgentRole;
  displayName: string;
  subname: string;
  baseUrl: string;
  agentId: string | null;
  bloxchainAccount: Address | null;
}) {
  const descriptions: Record<AgentRole, string> = {
    scout:
      'Seekoor scans live Polymarket Gamma markets and maps Doom or Bloom user conviction into weighted YES/NO baskets.',
    critic:
      'Doomoor adversarially audits Seekoor picks for double-negative framing errors, thin liquidity, and correlated duplicates.',
    trader:
      'Tradoor executes Sepolia Uniswap swaps (x-permit2-disabled) and signs Bloxchain MetaTransaction payloads.',
    warden:
      'Watchoor broadcasts approved meta-transactions via BROADCASTER_ROLE, tracks live P&L, settles positions, and posts ERC-8004 feedback.',
  };

  const services: Array<{ name: string; endpoint: string; version?: string }> = [
    { name: 'A2A', endpoint: `${params.baseUrl}/a2a/${params.role}`, version: '0.3.0' },
    { name: 'MCP', endpoint: `${params.baseUrl}/mcp/${params.role}`, version: '2025-06-18' },
  ];
  if (params.role === 'scout') {
    services.push({ name: 'x402', endpoint: `${params.baseUrl}/api/x402/thesis`, version: '1.0' });
  }

  return {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: `${params.displayName} (${params.subname})`,
    role: params.role,
    ensName: params.subname,
    description: descriptions[params.role],
    active: true,
    x402Support: params.role === 'scout',
    bloxchainAccount: params.bloxchainAccount,
    services,
    registrations: params.agentId
      ? [
          {
            agentRegistry: `eip155:11155111:${SEPOLIA_ADDRESSES.erc8004.identityRegistry}`,
            agentId: Number(params.agentId),
          },
        ]
      : [],
    supportedTrust: ['reputation'],
  };
}
