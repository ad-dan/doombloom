import { AddressLookupTableAccount, Keypair, PublicKey } from '@solana/web3.js';
import {
  PREDICT_MARKET_ACCOUNT_SIZE,
  buildMultiLegSwapVersionedTx,
  createReadOnlyPmAmmClient,
  getSolanaConnection,
  marketState,
  minOutput,
  quoteSwap,
} from '../src/lib/pm-amm.js';

async function main() {
  const connection = getSolanaConnection();
  const client = createReadOnlyPmAmmClient(connection);

  console.log('Program ID:', client.programId.toBase58());
  console.log('Collateral Mint:', client.collateralMint.toBase58());

  const allMarkets = await client.fetchAllMarkets(PREDICT_MARKET_ACCOUNT_SIZE);
  console.log(`Fetched ${allMarkets.length} markets (size ${PREDICT_MARKET_ACCOUNT_SIZE}) on Devnet.`);

  const now = Math.floor(Date.now() / 1000);
  const active = allMarkets.filter((m) => {
    const st = marketState(m.account, now);
    return !st.resolved && !st.expired;
  });
  console.log(`Active (unexpired & unresolved) markets: ${active.length}`);

  const sample = active.slice(0, 4);
  for (const entry of sample) {
    const st = marketState(entry.account, now);
    const quote = quoteSwap(entry.account, 'usdcToYes', 5_000_000, now);
    const minOut = minOutput(quote, 100);
    const name = Buffer.from(entry.account.name).toString('utf8').replace(/\0/g, '').trim();
    console.log(
      `  [${entry.account.marketId.toString()}] ${entry.publicKey.toBase58()} | "${name}" | yesPrice=${(
        st.price * 100
      ).toFixed(1)}% | 5 USDC -> ${(quote.out / 1e6).toFixed(4)} YES (minOut=${minOut})`,
    );
  }

  const dummyUser = Keypair.generate().publicKey;
  if (sample.length >= 2) {
    const twoLeg = await buildMultiLegSwapVersionedTx({
      connection,
      client,
      userPubkey: dummyUser,
      legs: sample.slice(0, 2).map((entry) => {
        const quote = quoteSwap(entry.account, 'usdcToYes', 5_000_000, now);
        return {
          marketPda: entry.publicKey,
          creatorAuthority: entry.account.authority,
          direction: 'usdcToYes',
          amountInMicro: 5_000_000,
          minOutputMicro: minOutput(quote, 100),
        };
      }),
    });
    console.log(
      `Compiled 2-leg v0 VersionedTransaction without ALT: ${twoLeg.tx.serialize().length} bytes / 1232 max.`,
    );
  }

  if (sample.length >= 4) {
    // Demonstrate 4-leg compression with an Address Lookup Table containing per-market accounts
    const altAddresses: PublicKey[] = [];
    for (const entry of sample) {
      altAddresses.push(
        entry.publicKey,
        client.yesMint(entry.publicKey),
        client.noMint(entry.publicKey),
        client.marketVault(entry.publicKey),
        entry.account.authority,
      );
    }
    const mockAlt = new AddressLookupTableAccount({
      key: Keypair.generate().publicKey,
      state: {
        deactivationSlot: BigInt('18446744073709551615'),
        lastExtendedSlot: 1,
        lastExtendedSlotStartIndex: 0,
        authority: dummyUser,
        addresses: altAddresses,
      },
    });
    const fourLeg = await buildMultiLegSwapVersionedTx({
      connection,
      client,
      userPubkey: dummyUser,
      lookupTables: [mockAlt],
      legs: sample.map((entry) => {
        const quote = quoteSwap(entry.account, 'usdcToYes', 5_000_000, now);
        return {
          marketPda: entry.publicKey,
          creatorAuthority: entry.account.authority,
          direction: 'usdcToYes',
          amountInMicro: 5_000_000,
          minOutputMicro: minOutput(quote, 100),
        };
      }),
    });
    console.log(
      `Compiled 4-leg v0 VersionedTransaction with ALT: ${fourLeg.tx.serialize().length} bytes / 1232 max.`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
