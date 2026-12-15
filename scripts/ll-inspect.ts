/** Prints what the chain says about a coin's LaunchLab pool (debugging).   npm run ll-inspect -- <mint> */
import 'dotenv/config';
import { PublicKey } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { LaunchpadPool, getPdaLaunchpadPoolId } from '@raydium-io/raydium-sdk-v2';
import { LAUNCHLAB_PROGRAMS, connect } from './common';

const mint = process.argv[2];
if (!mint) throw new Error('Usage: npm run ll-inspect -- <mint>');
const { connection, mainnet } = await connect();
const program = new PublicKey(mainnet ? LAUNCHLAB_PROGRAMS.mainnet : LAUNCHLAB_PROGRAMS.devnet);
const id = getPdaLaunchpadPoolId(program, new PublicKey(mint), NATIVE_MINT).publicKey;
const info = await connection.getAccountInfo(id);
console.log('Pool address:', id.toBase58());
if (!info) throw new Error('No pool for this mint on this network.');
const p = LaunchpadPool.decode(info.data);
const out: Record<string, string> = {};
for (const [k, v] of Object.entries(p)) out[k] = typeof v === 'object' && v && 'toString' in v ? String(v) : String(v);
console.log(out);
