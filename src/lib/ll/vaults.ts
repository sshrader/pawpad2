// Raydium's two LaunchLab fee vaults (platform and creator) are program addresses. The devnet program was upgraded to derive
// them with an extra seed; the SDK (0.2.87-alpha) and mainnet still use the older form. These helpers find the newer
// addresses and swap them into transactions the SDK built, so either version of the program is served.
import { Connection, PublicKey, TransactionMessage, VersionedTransaction, AddressLookupTableAccount, TransactionInstruction } from '@solana/web3.js';
import { getPdaCreatorVault, getPdaPlatformVault } from '@raydium-io/raydium-sdk-v2';

const pda = (seed: string, owner: PublicKey, quote: PublicKey, program: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from(seed), owner.toBuffer(), quote.toBuffer()], program)[0];

export const vaultPair = {
  platform: (program: PublicKey, platform: PublicKey, quote: PublicKey) => ({ sdk: getPdaPlatformVault(program, platform, quote).publicKey, upgraded: pda('platform_fee_vault_seed', platform, quote, program) }),
  creator: (program: PublicKey, creator: PublicKey, quote: PublicKey) => ({ sdk: getPdaCreatorVault(program, creator, quote).publicKey, upgraded: pda('creator_fee_vault_seed', creator, quote, program) })
};

// Replaces account addresses in the launch program's own instructions. Nothing else in them changes.
export type VaultPair = { sdk: PublicKey; upgraded: PublicKey };
export function swapKeys(instructions: TransactionInstruction[], program: PublicKey, pairs: VaultPair[]) {
  for (const ix of instructions) {
    if (!ix.programId.equals(program)) continue;
    ix.keys = ix.keys.map((k) => { const p = pairs.find((x: VaultPair) => x.sdk.equals(k.pubkey)); return p ? { ...k, pubkey: p.upgraded } : k; });
  }
  return instructions;
}

export async function withUpgradedVaults(conn: Connection, tx: VersionedTransaction, program: PublicKey, pairs: VaultPair[]) {
  const tables: AddressLookupTableAccount[] = [];
  for (const l of tx.message.addressTableLookups || []) tables.push((await conn.getAddressLookupTable(l.accountKey)).value!);
  const msg = TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: tables });
  swapKeys(msg.instructions, program, pairs);
  return new VersionedTransaction(msg.compileToV0Message(tables));
}
