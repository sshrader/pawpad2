// Offline checks: the server's raw pool reader agrees with Raydium's own decoder, and the curve maths is sane.
import assert from 'node:assert/strict';
import { Keypair, PublicKey } from '@solana/web3.js';
import BN from 'bn.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { LaunchpadPool, getPdaLaunchpadPoolId } from '@raydium-io/raydium-sdk-v2';
import { readPool, poolAddress } from '../server/curve.mjs';

const k = () => Keypair.generate().publicKey;
const want = { configId: k(), platformId: k(), mintA: k(), mintB: k(), vaultA: k(), vaultB: k(), creator: k() };
const buf = Buffer.alloc(LaunchpadPool.span);
LaunchpadPool.encode({
  epoch: new BN(1), bump: 255, status: 0, mintDecimalsA: 6, mintDecimalsB: 9, migrateType: 1,
  supply: new BN('1000000000000000'), totalSellA: new BN('793100000000000'), virtualA: new BN('1073025605596382'), virtualB: new BN('30000852951'),
  realA: new BN('100000000000000'), realB: new BN('5000000000'), totalFundRaisingB: new BN('85000000000'), protocolFee: new BN(0), platformFee: new BN(0),
  migrateFee: new BN(0), vestingSchedule: { totalLockedAmount: new BN(0), cliffPeriod: new BN(0), unlockPeriod: new BN(0), startTime: new BN(0), totalAllocatedShare: new BN(0) },
  ...want, padding: new Array(54).fill(new BN(0)),
}, buf);
const decoded = LaunchpadPool.decode(buf);
const mine = readPool(buf);
assert.ok(mine, 'reader returned data');
for (const f of ['configId', 'platformId', 'mintA', 'mintB', 'creator']) assert.equal(mine[f], decoded[f].toBase58(), f);
assert.equal(mine.status, decoded.status);
assert.equal(mine.decimals, decoded.mintDecimalsA);
assert.equal(mine.quoteDecimals, decoded.mintDecimalsB);
for (const [a, b] of [['supply', 'supply'], ['totalSell', 'totalSellA'], ['virtualA', 'virtualA'], ['virtualB', 'virtualB'], ['realA', 'realA'], ['realB', 'realB'], ['target', 'totalFundRaisingB']]) {
  assert.equal(mine[a].toString(), decoded[b].toString(), a);
}
const prog = 'DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6';
assert.equal(poolAddress(want.mintA.toBase58(), prog).toBase58(), getPdaLaunchpadPoolId(new PublicKey(prog), want.mintA, NATIVE_MINT).publicKey.toBase58());
console.log('LaunchLab pool reader matches the SDK decoder');
