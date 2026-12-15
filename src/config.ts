import { clusterApiUrl } from '@solana/web3.js';

export type Cluster = 'devnet' | 'testnet' | 'mainnet-beta';

const c = import.meta.env.VITE_CLUSTER;
export const CLUSTER: Cluster = c === 'mainnet-beta' || c === 'mainnet' ? 'mainnet-beta' : c === 'testnet' ? 'testnet' : 'devnet';
export const IS_MAINNET = CLUSTER === 'mainnet-beta';
// The free public mainnet RPC blocks browser traffic, so mainnet needs your own RPC URL (restricted to your domain).
if (IS_MAINNET && !import.meta.env.VITE_RPC_URL) console.error('VITE_RPC_URL is required on mainnet.');
export const RPC_URL: string = import.meta.env.VITE_RPC_URL || clusterApiUrl(CLUSTER);
const q = IS_MAINNET ? '' : `?cluster=${CLUSTER}`;

export const explorerAddress = (address: string) => `https://explorer.solana.com/address/${address}${q}`;
export const explorerTx = (signature: string) => `https://explorer.solana.com/tx/${signature}${q}`;

// A launch costs roughly 0.009 SOL in rent plus fees. Keep a margin.
export const MIN_SOL_TO_LAUNCH = 0.02;

// Your Raydium LaunchLab platform account, created once at /#/admin (or with `npm run ll-platform`).
// When set, coins launch on a Raydium LaunchLab curve, trade on the site, and your platform fee goes to your wallet.
// When empty, the app falls back to plain tokens with no trading.
export const PLATFORM_ID: string = (import.meta.env.VITE_PLATFORM_ID || '').trim();
export const CURVE_ON = PLATFORM_ID.length > 0;
// Raydium's LaunchLab program. The address differs per network. Override only if Raydium moves it.
export const LAUNCHLAB_PROGRAM: string =
  (import.meta.env.VITE_LAUNCHLAB_PROGRAM || '').trim() ||
  (IS_MAINNET ? 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj' : 'DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6');
// A curve launch needs a little more SOL for the pool accounts.
export const MIN_SOL_TO_LAUNCH_CURVE = 0.05;
// The most SOL a creator may spend on the first buy at launch (a client-side limit, change it in .env).
export const MAX_DEV_BUY_SOL = Number(import.meta.env.VITE_MAX_DEV_BUY_SOL || 5);
// Priority fee (micro-lamports per compute unit) added to launch and trade transactions. Useful on mainnet.
export const PRIORITY_FEE = Number(import.meta.env.VITE_PRIORITY_FEE || (IS_MAINNET ? 300000 : 0));
