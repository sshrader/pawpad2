// Raydium LaunchLab, in the browser: launch a coin on a bonding curve, quote and trade it, and claim fees.
// Replaces the Meteora curve code. Every transaction is built by Raydium's SDK, checked here, dry-run, then approved in the wallet.
import { Buffer } from 'buffer/index.js';
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, createCloseAccountInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import type { WalletContextState } from '@solana/wallet-adapter-react';
import {
  Curve, DEV_API_URLS, LaunchpadConfig, LaunchpadPool, PlatformConfig, Raydium, TxVersion,
  getPdaLaunchpadConfigId, getPdaLaunchpadPoolId, getPdaPlatformId,
} from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';
import { IS_MAINNET, LAUNCHLAB_PROGRAM, PLATFORM_ID, PRIORITY_FEE } from '../config';
import { checkLaunchTx } from './ll/guard';
import { swapKeys, vaultPair, withUpgradedVaults, type VaultPair } from './ll/vaults';

void Buffer;

export const BASE_DECIMALS = 6;
export const QUOTE_DECIMALS = 9; // SOL
export type Quote = { out: number; min: number };

const program = () => new PublicKey(LAUNCHLAB_PROGRAM);
const platform = () => new PublicKey(PLATFORM_ID);

function loadRaydium(connection: Connection, owner?: PublicKey) {
  return Raydium.load({
    connection, owner, cluster: IS_MAINNET ? 'mainnet' : 'devnet', disableFeatureCheck: true, disableLoadToken: true, blockhashCommitment: 'confirmed',
    ...(IS_MAINNET ? {} : { urlConfigs: DEV_API_URLS }),
  });
}
const budget = (units: number) => (PRIORITY_FEE ? { units, microLamports: PRIORITY_FEE } : undefined);

export const toUnits = (n: number, decimals: number): BN => {
  // Go through a string so large amounts do not lose precision as floats.
  const [whole, frac = ''] = n.toFixed(decimals).split('.');
  return new BN(whole + frac.padEnd(decimals, '0').slice(0, decimals));
};
export const fromUnits = (b: BN, decimals: number): number => Number(b.toString()) / 10 ** decimals;

/** Simulates a transaction (no signature needed). On Raydium's newer program the fee vault addresses differ from the SDK's;
 *  when the first try fails for that reason it swaps them in and tries again. Returns the transaction to use. */
async function dryRun(connection: Connection, tx: VersionedTransaction, pairs: VaultPair[], check?: (t: VersionedTransaction) => Promise<void>): Promise<VersionedTransaction> {
  const simulate = (t: VersionedTransaction) => connection.simulateTransaction(t, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  let sim = await simulate(tx);
  if (sim.value.err && /"Custom":6002/.test(JSON.stringify(sim.value.err))) {
    const fixed = await withUpgradedVaults(connection, tx, program(), pairs);
    if (check) await check(fixed);
    const again = await simulate(fixed);
    if (!again.value.err) return fixed;
    sim = again;
  }
  if (sim.value.err) {
    const logs = (sim.value.logs ?? []).filter((l) => /error|fail|insufficient|custom program/i.test(l)).slice(-3).join(' | ');
    throw new Error(`The network rejected this transaction: ${JSON.stringify(sim.value.err)} ${logs}`.trim());
  }
  return tx;
}

async function sendOne(connection: Connection, wallet: WalletContextState, tx: VersionedTransaction): Promise<string> {
  const latest = await connection.getLatestBlockhash('confirmed');
  const signature = await wallet.sendTransaction!(tx, connection, { preflightCommitment: 'confirmed' });
  await connection.confirmTransaction({ signature, ...latest }, 'confirmed');
  return signature;
}

export type LaunchResult = { mint: string; signature: string; buyError?: string };

/** Creates the token and its LaunchLab curve. With a first buy, Raydium puts it in the same transaction when it fits;
 *  otherwise the buy is a second transaction and is reported as such. */
export async function createCoinOnCurve(
  connection: Connection,
  wallet: WalletContextState,
  input: { name: string; symbol: string; uri: string; devBuySol?: number },
  onStage: (s: 'signing' | 'confirming') => void,
): Promise<LaunchResult> {
  if (!wallet.publicKey || !wallet.sendTransaction) throw new Error('Connect a wallet first.');
  const user = wallet.publicKey, prog = program(), plat = platform();
  const configId = getPdaLaunchpadConfigId(prog, NATIVE_MINT, 0, 0).publicKey; // SOL pairs, constant product curve
  const [conf, platInfo] = await connection.getMultipleAccountsInfo([configId, plat], 'confirmed');
  if (!conf) throw new Error('The LaunchLab curve settings were not found on this network.');
  if (!platInfo || !platInfo.owner.equals(prog)) throw new Error('The Pawpad platform account was not found on this network. Check VITE_PLATFORM_ID.');
  const platformCfg = PlatformConfig.decode(platInfo.data);

  const mint = Keypair.generate();
  const lamports = new BN(Math.round((input.devBuySol ?? 0) * LAMPORTS_PER_SOL));
  const raydium = await loadRaydium(connection, user);
  const out = await raydium.launchpad.createLaunchpad({
    programId: prog, platformId: plat, mintA: mint.publicKey, decimals: BASE_DECIMALS,
    name: input.name, symbol: input.symbol, uri: input.uri, migrateType: 'cpmm',
    configId, configInfo: LaunchpadConfig.decode(conf.data), platformAllowConfig: !!platformCfg.restrictGlobalConfig,
    txVersion: TxVersion.V0, slippage: new BN(100), buyAmount: lamports, createOnly: lamports.isZero(),
    extraSigners: [mint], computeBudgetConfig: budget(400000),
  });
  let txs = out.transactions as VersionedTransaction[];
  const pairs = [vaultPair.platform(prog, plat, NATIVE_MINT), vaultPair.creator(prog, user, NATIVE_MINT)];
  const expect = (i: number) => ({ user, mint: mint.publicKey, program: prog, platform: plat, lamports, first: i === 0 });

  // Refuse anything that is not "create this one coin on our platform, and spend at most the first buy".
  for (let i = 0; i < txs.length; i++) await checkLaunchTx(connection, txs[i], expect(i));
  txs[0] = await dryRun(connection, txs[0], pairs, (t) => checkLaunchTx(connection, t, expect(0)));

  onStage('signing');
  // The new coin's own key signs first, then the wallet adds its approval.
  for (const t of txs) if (t.message.staticAccountKeys.slice(0, t.message.header.numRequiredSignatures).some((k) => k.equals(mint.publicKey))) t.sign([mint]);
  let signature = '';
  let buyError: string | undefined;
  for (let i = 0; i < txs.length; i++) {
    try {
      const sig = await sendOne(connection, wallet, txs[i]);
      if (i === 0) {
        signature = sig;
        onStage('confirming');
      }
    } catch (e) {
      if (i === 0) throw e;
      buyError = e instanceof Error ? e.message : String(e);
      break;
    }
  }
  return { mint: mint.publicKey.toBase58(), signature, ...(buyError ? { buyError } : {}) };
}

// ---------- reading a pool ----------

type PoolData = { pool: ReturnType<typeof LaunchpadPool.decode>; config: ReturnType<typeof LaunchpadConfig.decode>; platform: ReturnType<typeof PlatformConfig.decode> };

async function readPool(connection: Connection, poolAddress: string): Promise<PoolData> {
  const info = await connection.getAccountInfo(new PublicKey(poolAddress), 'confirmed');
  if (!info) throw new Error('This coin has no trading pool yet.');
  const pool = LaunchpadPool.decode(info.data);
  const [c, p] = await connection.getMultipleAccountsInfo([pool.configId, pool.platformId], 'confirmed');
  if (!c || !p) throw new Error('Could not read the pool settings.');
  return { pool, config: LaunchpadConfig.decode(c.data), platform: PlatformConfig.decode(p.data) };
}

/** Is the pool still on the curve? After graduation, trading happens on a regular DEX instead. progress is 0 to 1. */
export async function curveStatus(connection: Connection, poolAddress: string): Promise<{ migrated: boolean; progress: number }> {
  const { pool } = await readPool(connection, poolAddress);
  const done = pool.status !== 0;
  const progress = done ? 1 : pool.totalFundRaisingB.isZero() ? 0 : Math.min(1, fromUnits(pool.realB, QUOTE_DECIMALS) / fromUnits(pool.totalFundRaisingB, QUOTE_DECIMALS));
  return { migrated: done, progress };
}

/** amount is in SOL when buying, in coin units when selling. */
export async function quoteSwap(connection: Connection, poolAddress: string, side: 'buy' | 'sell', amount: number, slippageBps = 100): Promise<Quote> {
  const { pool, config, platform: plat } = await readPool(connection, poolAddress);
  if (pool.status !== 0) throw new Error('This coin has left the curve.');
  const common = {
    poolInfo: pool, protocolFeeRate: config.tradeFeeRate, platformFeeRate: plat.feeRate, curveType: config.curveType,
    shareFeeRate: new BN(0), creatorFeeRate: plat.creatorFeeRate, transferFeeConfigA: undefined, slot: await connection.getSlot(),
  };
  let out: BN;
  if (side === 'buy') {
    const r = Curve.buyExactIn({ ...common, amountB: toUnits(amount, QUOTE_DECIMALS) });
    out = r.amountA.amount.sub(r.amountA.fee ?? new BN(0));
  } else {
    out = Curve.sellExactIn({ ...common, amountA: toUnits(amount, BASE_DECIMALS) }).amountB;
  }
  const dec = side === 'buy' ? BASE_DECIMALS : QUOTE_DECIMALS;
  return { out: fromUnits(out, dec), min: fromUnits(out.muln(10_000 - slippageBps).divn(10_000), dec) };
}

export async function swap(
  connection: Connection,
  wallet: WalletContextState,
  poolAddress: string,
  side: 'buy' | 'sell',
  amount: number,
  slippageBps = 100,
): Promise<string> {
  if (!wallet.publicKey || !wallet.sendTransaction) throw new Error('Connect a wallet first.');
  const user = wallet.publicKey, prog = program();
  const { pool } = await readPool(connection, poolAddress);
  if (pool.status !== 0) throw new Error('This coin has left the curve.');
  const raydium = await loadRaydium(connection, user);
  const base = { programId: prog, mintA: pool.mintA, slippage: new BN(slippageBps), txVersion: TxVersion.V0 as const, computeBudgetConfig: budget(300000) };
  const out =
    side === 'buy'
      ? await raydium.launchpad.buyToken({ ...base, buyAmount: toUnits(amount, QUOTE_DECIMALS) })
      : await raydium.launchpad.sellToken({ ...base, sellAmount: toUnits(amount, BASE_DECIMALS) });
  const pairs = [vaultPair.platform(prog, pool.platformId, NATIVE_MINT), vaultPair.creator(prog, pool.creator, NATIVE_MINT)];
  const tx = await dryRun(connection, out.transaction as VersionedTransaction, pairs);
  return sendOne(connection, wallet, tx);
}

// ---------- fees ----------

const vaultBalance = async (connection: Connection, vault: PublicKey) =>
  (await connection.getAccountInfo(vault)) ? Number((await connection.getTokenAccountBalance(vault)).value.uiAmountString) : 0;

// A fee vault can live at either of two addresses (the SDK's, or the one newer program versions use), and both can exist.
// Read both and report each one that holds money, so a fee is never missed because the other address was checked first.
type Held = { key: PublicKey; upgraded: boolean; sol: number };
async function heldIn(connection: Connection, pair: VaultPair): Promise<Held[]> {
  const out: Held[] = [];
  for (const [key, upgraded] of [[pair.sdk, false], [pair.upgraded, true]] as const) {
    out.push({ key, upgraded, sol: await vaultBalance(connection, key).catch(() => 0) });
  }
  return out;
}
const sum = (h: Held[]) => h.reduce((a, v) => a + v.sol, 0);

/** SOL waiting for the platform in its fee vault (how newer versions of the program pay it out). */
export async function platformFees(connection: Connection): Promise<number> {
  return sum(await heldIn(connection, vaultPair.platform(program(), platform(), NATIVE_MINT)));
}

export type PoolFee = { pool: string; sol: number };

/** SOL the platform has earned that still sits inside each coin's pool (how the program keeps it until someone claims per pool).
 *  Only pools on this platform count. Pass the pool addresses of your coins. */
export async function platformPoolFees(connection: Connection, pools: string[]): Promise<PoolFee[]> {
  const keys = pools.map((p) => new PublicKey(p));
  const out: PoolFee[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const infos = await connection.getMultipleAccountsInfo(keys.slice(i, i + 100), 'confirmed');
    infos.forEach((info, j) => {
      if (!info || !info.owner.equals(program())) return;
      const pool = LaunchpadPool.decode(info.data);
      if (!pool.platformId.equals(platform()) || pool.platformFee.isZero()) return;
      out.push({ pool: keys[i + j].toBase58(), sol: fromUnits(pool.platformFee, QUOTE_DECIMALS) });
    });
  }
  return out;
}

export type PoolDiag = { pool: string; found: boolean; onOurPlatform: boolean; platform: string; raisedSol: number; platformFeeSol: number; protocolFeeSol: number; status: number };

/** Raw facts about each listed pool, for working out where fees went when the totals look wrong. */
export async function poolDiagnostics(connection: Connection, pools: string[]): Promise<PoolDiag[]> {
  const keys = pools.slice(0, 100).map((p) => new PublicKey(p));
  const infos = await connection.getMultipleAccountsInfo(keys, 'confirmed');
  return infos.map((info, i) => {
    const pool = keys[i].toBase58();
    if (!info || !info.owner.equals(program())) return { pool, found: false, onOurPlatform: false, platform: '', raisedSol: 0, platformFeeSol: 0, protocolFeeSol: 0, status: -1 };
    const p = LaunchpadPool.decode(info.data);
    return {
      pool, found: true, onOurPlatform: p.platformId.equals(platform()), platform: p.platformId.toBase58(),
      raisedSol: fromUnits(p.realB, QUOTE_DECIMALS), platformFeeSol: fromUnits(p.platformFee, QUOTE_DECIMALS), protocolFeeSol: fromUnits(p.protocolFee, QUOTE_DECIMALS), status: p.status,
    };
  });
}

/** SOL waiting for a creator in their creator-fee vault. */
export async function creatorFees(connection: Connection, creator: PublicKey): Promise<number> {
  return sum(await heldIn(connection, vaultPair.creator(program(), creator, NATIVE_MINT)));
}

// Fees arrive as wrapped SOL. Closing that account in the same transaction turns it back into ordinary SOL.
const unwrap = (user: PublicKey) => createCloseAccountInstruction(getAssociatedTokenAddressSync(NATIVE_MINT, user, false, TOKEN_PROGRAM_ID), user, user);

async function sendLegacy(connection: Connection, wallet: WalletContextState, tx: Transaction): Promise<string> {
  const user = wallet.publicKey!;
  if (!tx.instructions.some((i) => i.programId.equals(ComputeBudgetProgram.programId))) {
    tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: 200000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_FEE || 10000 }));
  }
  const latest = await connection.getLatestBlockhash('confirmed');
  tx.feePayer = user;
  tx.recentBlockhash = latest.blockhash;
  const sim = await connection.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true });
  if (sim.value.err) throw new Error(`The claim would fail: ${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).slice(-3).join(' | ')}`);
  const signature = await wallet.sendTransaction!(tx, connection);
  await connection.confirmTransaction({ signature, ...latest }, 'confirmed');
  return signature;
}

/** The platform owner claims the site's fee: whatever sits in the platform vault, plus whatever each listed pool holds.
 *  The chain only accepts the platform's claim wallet. A few pools go in one transaction; more take several approvals. */
export async function claimPlatformFees(connection: Connection, wallet: WalletContextState, pools: string[] = []): Promise<string> {
  if (!wallet.publicKey || !wallet.sendTransaction) throw new Error('Connect a wallet first.');
  const user = wallet.publicKey;
  const raydium = await loadRaydium(connection, user);
  const prog = program(), plat = platform();
  const pair = vaultPair.platform(prog, plat, NATIVE_MINT);
  const parts: Transaction[] = [];
  for (const held of await heldIn(connection, pair)) {
    if (held.sol <= 0) continue;
    const { transaction } = await raydium.launchpad.claimVaultPlatformFee({ programId: prog, platformId: plat, mintB: NATIVE_MINT, txVersion: TxVersion.LEGACY });
    const tx = transaction as Transaction;
    if (held.upgraded) swapKeys(tx.instructions, prog, [pair]); // the SDK builds the claim for its own address
    parts.push(tx);
  }
  for (const pool of pools) {
    const { transaction } = await raydium.launchpad.claimPlatformFee({ programId: prog, platformId: plat, platformClaimFeeWallet: user, poolId: new PublicKey(pool), txVersion: TxVersion.LEGACY });
    parts.push(transaction as Transaction);
  }
  if (!parts.length) throw new Error('There is nothing to claim yet.');
  let last = '';
  const PER_TX = 4;
  for (let i = 0; i < parts.length; i += PER_TX) {
    const tx = new Transaction();
    for (const p of parts.slice(i, i + PER_TX)) tx.add(...p.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId)));
    tx.add(unwrap(user));
    last = await sendLegacy(connection, wallet, tx);
  }
  return last;
}

/** A coin's creator claims the creator share of the trading fee (only when the platform sets one). */
export async function claimCreatorFees(connection: Connection, wallet: WalletContextState): Promise<string> {
  if (!wallet.publicKey || !wallet.sendTransaction) throw new Error('Connect a wallet first.');
  const user = wallet.publicKey;
  const raydium = await loadRaydium(connection, user);
  const prog = program();
  const pair = vaultPair.creator(prog, user, NATIVE_MINT);
  const tx = new Transaction();
  for (const held of await heldIn(connection, pair)) {
    if (held.sol <= 0) continue;
    const { transaction } = await raydium.launchpad.claimCreatorFee({ programId: prog, mintB: NATIVE_MINT, txVersion: TxVersion.LEGACY });
    const part = transaction as Transaction;
    if (held.upgraded) swapKeys(part.instructions, prog, [pair]);
    tx.add(...part.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId)));
  }
  if (!tx.instructions.length) throw new Error('There is nothing to claim yet.');
  tx.add(unwrap(user));
  return sendLegacy(connection, wallet, tx);
}

// ---------- the owner's one-time platform setup ----------

export type PlatformSettings = { feeBps: number; creatorFeeBps: number; name: string; web: string; img: string };

/** The platform address this wallet would get (it is derived from the wallet, so one wallet has one platform per network). */
export const platformAddressFor = (owner: PublicKey) => getPdaPlatformId(program(), owner).publicKey;

/** Changes the site fee on future trades. Only the platform's admin wallet (the one that created it) can sign this. */
export async function updatePlatformFee(connection: Connection, wallet: WalletContextState, feeBps: number): Promise<string> {
  if (!wallet.publicKey || !wallet.sendTransaction) throw new Error('Connect a wallet first.');
  if (!(feeBps >= 0 && feeBps <= 200)) throw new Error('The platform fee must be 0 to 2%.');
  const raydium = await loadRaydium(connection, wallet.publicKey);
  const { transaction } = await raydium.launchpad.updatePlatformConfig({
    programId: program(), platformAdmin: wallet.publicKey, platformId: platform(),
    updateInfo: { type: 'updateFeeRate', value: new BN(Math.round(feeBps * 100)) }, txVersion: TxVersion.LEGACY,
  });
  return sendLegacy(connection, wallet, transaction as Transaction);
}

/** Creates Pawpad's own LaunchLab platform, so the platform fee goes to the signing wallet. Returns its address. */
export async function createPlatform(connection: Connection, wallet: WalletContextState, s: PlatformSettings): Promise<string> {
  if (!wallet.publicKey || !wallet.sendTransaction) throw new Error('Connect a wallet first.');
  const user = wallet.publicKey, prog = program();
  const id = platformAddressFor(user);
  if (await connection.getAccountInfo(id)) return id.toBase58(); // already made by this wallet
  if (!(s.feeBps >= 0 && s.feeBps <= 200)) throw new Error('The platform fee must be 0 to 2%.');
  if (!(s.creatorFeeBps >= 0 && s.creatorFeeBps <= 50)) throw new Error('The creator fee must be 0 to 0.5%.');
  const raydium = await loadRaydium(connection, user);
  const cpmm = await raydium.api.getCpmmConfigs();
  const first = cpmm.find((c: { index: number }) => c.index === 0) || cpmm[0];
  if (!first) throw new Error('Could not read the CPMM pool settings from Raydium.');
  const { transaction } = await raydium.launchpad.createPlatformConfig({
    programId: prog, platformAdmin: user, platformClaimFeeWallet: user, platformLockNftWallet: user, platformVestingWallet: user,
    cpConfigId: new PublicKey(first.id), transferFeeExtensionAuth: user,
    // At graduation 90% of the pool's liquidity is burned and 10% is locked for the platform.
    migrateCpLockNftScale: { platformScale: new BN(100000), creatorScale: new BN(0), burnScale: new BN(900000) },
    feeRate: new BN(Math.round(s.feeBps * 100)), creatorFeeRate: new BN(Math.round(s.creatorFeeBps * 100)),
    name: s.name, web: s.web, img: s.img, txVersion: TxVersion.LEGACY,
  });
  await sendLegacy(connection, wallet, transaction as Transaction);
  return id.toBase58();
}

export { getPdaLaunchpadPoolId };
