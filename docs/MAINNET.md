# Mainnet runbook

The code now supports mainnet (`VITE_CLUSTER=mainnet-beta`). Read `docs/GO_LIVE.md` first: the legal, moderation and security items there are not code and are not done.

## What the code now enforces
- The server refuses to start on mainnet unless `SOLANA_CLUSTER=mainnet-beta`, `MARKET_MODE=live`, `PLATFORM_ID`, `PINATA_JWT` and a non-public RPC are all set. It checks the real network from the RPC's genesis hash, so a devnet URL can't pass as mainnet and the reverse.
- Platform scripts (`ll-platform`, `ll-fees`, `ll-inspect`) print which network they are on. Anything that spends real SOL needs `--confirm-mainnet`.
- Beta controls: `LAUNCH_ALLOWLIST` (only listed wallets launch), `MAX_LAUNCHES_PER_WALLET_PER_DAY`, a per-IP API limit, optional `BLOCKED_COUNTRIES`, security headers, optional HSTS.
- Uploads are tied to the wallet that made them, and only that wallet can register the coin.
- The banner, footer and trade box switch to real-money warnings; the "Get test SOL" button is devnet only; explorer links drop `?cluster=`.

## Steps
1. **The platform wallet.** Use a hardware wallet (Ledger via Phantom) or multisig for the wallet that creates the platform. It earns the site fee and can claim it, FOREVER (it is written into the platform account). Back up its recovery phrase offline.
   - Fees are claimed by connecting that wallet at `https://<your site>/#/admin` and clicking Claim site fee. The `ll-fees` script only works when the platform wallet is the key-file wallet (devnet).
2. **RPC.** Get a paid mainnet RPC. Use one key for the server (`SOLANA_RPC_URL`) and a separate domain-restricted key for the browser (`VITE_RPC_URL`).
3. **Check the fee numbers.** Decide the site fee (0 to 2%) and creator share (0 to 0.5%). Confirm Raydium's current protocol fee, which is added on top.
4. **Create the platform.** Deploy once with `VITE_CLUSTER=mainnet-beta`, `SETUP_MODE=1`, and `PLATFORM_ID` / `VITE_PLATFORM_ID` empty (launching is off in this mode), open `/#/admin` with the platform wallet and click Create platform. Put the printed address in both `PLATFORM_ID` and `VITE_PLATFORM_ID`, then remove `SETUP_MODE` and redeploy.
5. **Server env (production).** `ADMIN_TOKEN=<long random value>` (without it `/#/admin` stays locked), `SOLANA_CLUSTER=mainnet-beta`, `MARKET_MODE=live`, `PINATA_JWT`, `LLM_API_KEY`, `LLM_DAILY_LIMIT`, `PUBLIC_BASE_URL=https://your-domain`, `TRUST_PROXY=1`, `HSTS=1`, `LAUNCH_ALLOWLIST=<your wallets>` for the beta.
6. **Build and run.** `VITE_CLUSTER=mainnet-beta VITE_RPC_URL=... VITE_PLATFORM_ID=... npm run build`, then `node server/index.mjs` behind HTTPS (Caddy, nginx, or Cloudflare). The server serves `dist/`.
7. **Smoke test with your own wallet and tiny amounts.** Launch one coin, buy, sell, check `/#/admin`, open the coin in Phantom. Then check whether it shows on the terminals you care about.
8. **Open up** by clearing `LAUNCH_ALLOWLIST` only after the checklist items you consider required are done.

## Still not done in code
- Postgres (the JSON file store is fine for a small beta only; back up `server/data/`). Hosts with ephemeral disks lose it on redeploy: use a persistent volume.
- Image moderation, report/hide, reserved-name blocking, output filter on pet text.
- Terms of service, privacy policy, geoblock list: need your lawyer.
- Rate limits and the launch counter are in memory; they reset on restart and don't span multiple server instances.
- No in-app trading after graduation (the coin trades on Jupiter and other DEXs).
