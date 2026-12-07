import { getSiteUrl, SITE_NAME, SITE_TAGLINE } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const siteUrl = getSiteUrl();

  const content = `# ${SITE_NAME}

> ${SITE_TAGLINE}. Doblo is a non-custodial prediction market app on Solana Devnet where you trade plain-English topics and takes instead of hunting individual YES/NO order books.

Users connect a Solana wallet (Phantom or Solflare), grab free Devnet Test USDC from the built-in faucet, and choose one of three flows: post a free market **Thesis** for the crowd to **APE** or **FADE**, make a quick **Doom** or **Bloom** directional call, or **Stan** a topic to earn 1% trading fees as a liquidity provider. Behind the scenes, a four-agent pipeline maps takes to live prediction markets (Polymarket, Kalshi, Jupiter Predict) or custom Solana \`pm-AMM\` pools, audits polarity, and packs multi-leg trades into a single wallet confirmation.

## Core Flows

- **Thesis (\`/thesis\`):** Write any market view in plain English for free (zero gas). Agents build a 2–4 leg market basket and an opposing Counter-Take. Other users can **APE** (back the basket) or **FADE** (flip every leg \`YES <-> NO\`) in one click.
- **Doom or Bloom (\`/doblo\`):** Pick a trending topic, choose **Doom** (bearish) or **Bloom** (bullish), pick a \`$2\`–\`$25\` Test USDC stake, and confirm in one signature.
- **Stan (\`/stan\`):** Provide \`$2\`–\`$25\` Test USDC liquidity to an entire topic instead of guessing YES or NO. Liquidity spreads across active topic pools, earns 1% fees on swaps, and auto-rotates out of expiring or skewed pools into fresh ones.

## App Pages

- [Home](${siteUrl}/): Landing page explaining Doblo's liquidity routing, shared pools, and three ways to play.
- [Thesis](${siteUrl}/thesis): Free thesis composer and live social feed with APE and FADE buttons.
- [Doblo](${siteUrl}/doblo): Quick topic selector for 1-click Doom or Bloom directional trades.
- [Stan](${siteUrl}/stan): Topic-level liquidity provider dashboard, fee tracker, and auto-rotation log.
- [Portfolio](${siteUrl}/positions): Active and settled positions with early sell and winning claim actions.
- [Agent Activity](${siteUrl}/agents): Real-time execution stream for Bloomer, Doomer, Zoomer, and Boomer.
- [Trusted Resolvers](${siteUrl}/rep): Market authority leaderboard ranked by reliability score.

## Agents

- **Bloomer (Scout):** Matches topics or tweets to Polymarket, Kalshi, Jupiter Predict, or custom Solana \`pm-AMM\` pools.
- **Doomer (Critic):** Audits \`YES\`/\`NO\` polarity alignment and expiry risk, and writes the opposing Counter-Take.
- **Zoomer (Trader):** Quotes \`pm-AMM\` swaps and packs multi-leg trades into a single Solana \`VersionedTransaction\`.
- **Boomer (Warden):** Seeds missing Devnet pools, tracks oracle and authority settlements, and scores resolvers.

## Optional

- **Network:** Solana Devnet (non-custodial; built-in 1,000 Test USDC faucet in the header).
- **Market Engine:** Custom \`pm-AMM\` Anchor program (\`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y\`) using Paradigm's Gaussian invariant with dynamic liquidity decay near expiry.
- **Test USDC Mint:** \`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ\`.
- **Stake Bounds:** \`$2\`–\`$25\` Test USDC per trade or Stan deposit; 1% Stan swap fee share / 2% USDC-leg curve fee.
`;

  return new Response(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
}
