// Raydium LaunchLab helpers (server side): check a new pool, and read its price. Plain RPC reads, no SDK needed here.
import { PublicKey } from '@solana/web3.js';

export const platformId = () => (process.env.PLATFORM_ID || process.env.VITE_PLATFORM_ID || '').trim();
export const curveEnabled = () => platformId().length > 0;

// Raydium's LaunchLab program on each network. A pool must be owned by one of them.
const PROGRAMS = ['LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj', 'DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6'];
const NATIVE_MINT = new PublicKey('So11111111111111111111111111111111111111112');

export const SUPPLY = () => Number(process.env.CURVE_SUPPLY || 1_000_000_000);

/** The pool address of a coin quoted in SOL, for either network's program. */
export const poolAddress = (mint, program) =>
  PublicKey.findProgramAddressSync([Buffer.from('pool'), new PublicKey(mint).toBuffer(), NATIVE_MINT.toBuffer()], new PublicKey(program))[0];

// Byte offsets follow LaunchpadPool in raydium-sdk-V2 launchpad/layout.ts.
export function readPool(data) {
  if (!data || data.length < 365) return null;
  const u64 = (o) => data.readBigUInt64LE(o);
  const key = (o) => new PublicKey(data.subarray(o, o + 32)).toBase58();
  return {
    status: data[17], decimals: data[18], quoteDecimals: data[19], supply: u64(21), totalSell: u64(29),
    virtualA: u64(37), virtualB: u64(45), realA: u64(53), realB: u64(61), target: u64(69),
    configId: key(141), platformId: key(173), mintA: key(205), mintB: key(237), creator: key(333),
  };
}

async function findPool(connection, mint) {
  for (const program of PROGRAMS) {
    const addr = poolAddress(mint, program);
    const info = await connection.getAccountInfo(addr, 'confirmed');
    if (info && info.owner.toBase58() === program) return { address: addr.toBase58(), data: readPool(info.data) };
  }
  return null;
}

/** Returns { pool } when the mint has a LaunchLab pool on OUR platform created by `creator`, else { error }. */
export async function verifyPool(connection, mint, creator) {
  const found = await findPool(connection, mint);
  if (!found || !found.data) return { error: 'No LaunchLab pool exists for this mint yet.' };
  const f = found.data;
  if (f.mintA !== mint) return { error: 'The pool belongs to a different coin.' };
  if (f.platformId !== platformId()) return { error: 'This pool was not made on the Pawpad platform.' };
  if (f.creator !== creator) return { error: 'Pool creator does not match the wallet.' };
  return { pool: found.address };
}

let sol = { at: 0, usd: null };
export async function solUsd() {
  if (Date.now() - sol.at < 60_000 && sol.usd) return sol.usd;
  try {
    const r = await fetch('https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112', {
      signal: AbortSignal.timeout(6000),
    });
    const pairs = ((await r.json()).pairs || []).filter((p) => p.baseToken?.address === 'So11111111111111111111111111111111111111112');
    pairs.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
    const usd = Number(pairs[0]?.priceUsd);
    if (usd > 0) sol = { at: Date.now(), usd };
  } catch {
    // fall through to the last known value or the fallback
  }
  return sol.usd || Number(process.env.SOL_USD_FALLBACK || 150);
}

const states = new Map();

/** Current state of a curve pool: market cap in SOL, curve progress (0 to 1), and whether it has graduated.
 *  Cached for 10 seconds, so polling pages do not hammer the RPC. */
export async function curveState(connection, poolAddr) {
  const hit = states.get(poolAddr);
  if (hit && Date.now() - hit.at < 10_000) return hit.value;
  const info = await connection.getAccountInfo(new PublicKey(poolAddr), 'confirmed');
  const p = info ? readPool(info.data) : null;
  if (!p) return null;
  const dec = 10 ** p.decimals, q = 10 ** p.quoteDecimals;
  const migrated = p.status === 2, done = p.status !== 0;
  // Spot price of a constant product curve, in SOL per token. Not meaningful once the pool has left the curve.
  const left = p.virtualA - p.realA;
  const priceSol = !done && left > 0n ? (Number(p.virtualB + p.realB) / q) / (Number(left) / dec) : 0;
  const progress = done ? 1 : p.target > 0n ? Math.min(1, Number((p.realB * 10000n) / p.target) / 10000) : 0;
  const value = { mcSol: priceSol * (Number(p.supply) / dec), priceSol, progress, migrated };
  states.set(poolAddr, { at: Date.now(), value });
  return value;
}
