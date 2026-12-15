/**
 * One-time setup: creates Pawpad's Raydium LaunchLab platform with the key-file wallet (devnet testing).
 * On mainnet prefer the /#/admin page with a hardware wallet, so no key file holds your fees.
 *
 *   npm run ll-platform                 create it (uses .devnet-keypair.json)
 *   npm run ll-platform -- --check      print the settings and the address without sending
 *
 *   PLATFORM_FEE_BPS=100       site fee on every trade, in basis points (100 = 1%, max 200)
 *   PLATFORM_CREATOR_BPS=0     creator share, in basis points (max 50)
 *   PLATFORM_NAME=Pawpad
 *   PLATFORM_WEB=https://your-site.example   PLATFORM_IMG=https://your-site.example/favicon.svg
 */
import 'dotenv/config';
import BN from 'bn.js';
import { PublicKey, Transaction } from '@solana/web3.js';
import { DEV_API_URLS, Raydium, TxVersion, getPdaPlatformId } from '@raydium-io/raydium-sdk-v2';
import { LAUNCHLAB_PROGRAMS, connect, loadPartner, requireMainnetConfirm } from './common';

const checkOnly = process.argv.includes('--check');
const num = (n: string, d: number) => (process.env[n] ? Number(process.env[n]) : d);
const feeBps = num('PLATFORM_FEE_BPS', 100), creatorBps = num('PLATFORM_CREATOR_BPS', 0);
if (!(feeBps >= 0 && feeBps <= 200)) throw new Error('PLATFORM_FEE_BPS must be 0 to 200.');
if (!(creatorBps >= 0 && creatorBps <= 50)) throw new Error('PLATFORM_CREATOR_BPS must be 0 to 50.');

const owner = loadPartner();
const { connection, mainnet } = await connect();
const program = new PublicKey(mainnet ? LAUNCHLAB_PROGRAMS.mainnet : LAUNCHLAB_PROGRAMS.devnet);
const id = getPdaPlatformId(program, owner.publicKey).publicKey;
console.log(`Platform owner and fee wallet: ${owner.publicKey.toBase58()}`);
console.log(`Platform address: ${id.toBase58()}`);
console.log(`Site fee ${feeBps / 100}%, creator fee ${creatorBps / 100}%`);
if (await connection.getAccountInfo(id)) {
  console.log('\nThis wallet already has a platform on this network. Use the address above.');
  console.log(`PLATFORM_ID=${id.toBase58()}\nVITE_PLATFORM_ID=${id.toBase58()}`);
  process.exit(0);
}
if (checkOnly) process.exit(0);
requireMainnetConfirm(mainnet, 'Creating the platform');

const raydium = await Raydium.load({ connection, owner, cluster: mainnet ? 'mainnet' : 'devnet', disableFeatureCheck: true, disableLoadToken: true, ...(mainnet ? {} : { urlConfigs: DEV_API_URLS }) });
const cpmm = await raydium.api.getCpmmConfigs();
const first = cpmm.find((c: { index: number }) => c.index === 0) || cpmm[0];
const { transaction } = await raydium.launchpad.createPlatformConfig({
  programId: program, platformAdmin: owner.publicKey, platformClaimFeeWallet: owner.publicKey, platformLockNftWallet: owner.publicKey, platformVestingWallet: owner.publicKey,
  cpConfigId: new PublicKey(first.id), transferFeeExtensionAuth: owner.publicKey,
  migrateCpLockNftScale: { platformScale: new BN(100000), creatorScale: new BN(0), burnScale: new BN(900000) },
  feeRate: new BN(feeBps * 100), creatorFeeRate: new BN(creatorBps * 100),
  name: process.env.PLATFORM_NAME || 'Pawpad', web: process.env.PLATFORM_WEB || 'https://example.com', img: process.env.PLATFORM_IMG || 'https://example.com/favicon.svg',
  txVersion: TxVersion.LEGACY,
});
const tx = transaction as Transaction;
const latest = await connection.getLatestBlockhash('confirmed');
tx.feePayer = owner.publicKey;
tx.recentBlockhash = latest.blockhash;
tx.sign(owner);
const sig = await connection.sendRawTransaction(tx.serialize());
await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
console.log(`\nPlatform created. Transaction: ${sig}\n\nAdd these two lines to .env, then restart:\n`);
console.log(`PLATFORM_ID=${id.toBase58()}\nVITE_PLATFORM_ID=${id.toBase58()}`);
