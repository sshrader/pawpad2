/**
 * Claim the site fee your platform earned (platform fee wallet = the key-file wallet that created it).
 *   npm run ll-fees            claim
 *   npm run ll-fees -- --check just show what is waiting
 * On mainnet use /#/admin with your hardware wallet instead.
 */
import 'dotenv/config';
import { PublicKey, Transaction } from '@solana/web3.js';
import { NATIVE_MINT, createCloseAccountInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { DEV_API_URLS, Raydium, TxVersion, getPdaPlatformVault } from '@raydium-io/raydium-sdk-v2';
import { LAUNCHLAB_PROGRAMS, connect, loadPartner, requireMainnetConfirm } from './common';

const checkOnly = process.argv.includes('--check');
const platform = new PublicKey((process.env.PLATFORM_ID || '').trim() || (() => { throw new Error('PLATFORM_ID is empty. Run `npm run ll-platform` first.'); })());
const owner = loadPartner();
const { connection, mainnet } = await connect();
const program = new PublicKey(mainnet ? LAUNCHLAB_PROGRAMS.mainnet : LAUNCHLAB_PROGRAMS.devnet);

// Newer devnet programs derive the vault with an extra seed; check both addresses.
const sdkVault = getPdaPlatformVault(program, platform, NATIVE_MINT).publicKey;
const upgraded = PublicKey.findProgramAddressSync([Buffer.from('platform_fee_vault_seed'), platform.toBuffer(), NATIVE_MINT.toBuffer()], program)[0];
let waiting = 0;
for (const v of [sdkVault, upgraded]) if (await connection.getAccountInfo(v)) waiting += Number((await connection.getTokenAccountBalance(v)).value.uiAmountString);
console.log(`Site fee waiting: ${waiting.toFixed(6)} SOL (wallet ${owner.publicKey.toBase58()})`);
if (checkOnly || !waiting) process.exit(0);
requireMainnetConfirm(mainnet, 'Claiming fees');

const raydium = await Raydium.load({ connection, owner, cluster: mainnet ? 'mainnet' : 'devnet', disableFeatureCheck: true, disableLoadToken: true, ...(mainnet ? {} : { urlConfigs: DEV_API_URLS }) });
const { transaction } = await raydium.launchpad.claimVaultPlatformFee({ programId: program, platformId: platform, mintB: NATIVE_MINT, txVersion: TxVersion.LEGACY });
const tx = transaction as Transaction;
if (await connection.getAccountInfo(upgraded)) {
  for (const ix of tx.instructions) if (ix.programId.equals(program)) ix.keys = ix.keys.map((k) => (k.pubkey.equals(sdkVault) ? { ...k, pubkey: upgraded } : k));
}
tx.add(createCloseAccountInstruction(getAssociatedTokenAddressSync(NATIVE_MINT, owner.publicKey), owner.publicKey, owner.publicKey));
const latest = await connection.getLatestBlockhash('confirmed');
tx.feePayer = owner.publicKey;
tx.recentBlockhash = latest.blockhash;
tx.sign(owner);
const sig = await connection.sendRawTransaction(tx.serialize());
await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
console.log(`Claimed. tx ${sig}`);
