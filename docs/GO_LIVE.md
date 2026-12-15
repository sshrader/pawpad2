# Going live: checklist

Not legal advice. Costs are rough estimates unless a source is named.

## 1. Decide and get advice (before spending on anything else)
- [ ] Talk to a lawyer who knows crypto. Ask: can you operate, where, and what must you avoid (securities, gambling, money transmission, consumer protection)? Taking trading fees is what usually makes a launchpad a regulated business.
- [ ] Terms of service, risk disclosure, privacy policy. Geoblock regions your lawyer says to.
- [ ] Set up an entity (for example an LLC) and a business bank/accounting setup.

## 2. Safety of what users see
- [ ] Image moderation: scan or review uploads before they are shown. Block illegal content.
- [ ] Report and hide button, plus a takedown process (copyright complaints).
- [ ] Reserved names: block well-known brands, people, and "official" lookalikes.
- [ ] Output filter on cat chat and lore (they publish text under your brand). Keep the AI label. Never give price predictions or advice.
- [ ] Per-wallet limits on launches and chat to stop spam.

## 3. Money and keys
- [ ] Use a NEW wallet for mainnet as your platform owner, not `.devnet-keypair.json`. Hardware wallet or a multisig (for example Squads) if you can. The platform fee is paid to the wallet that creates the platform.
- [ ] Create the mainnet platform at `/#/admin` with that wallet. Decide the numbers deliberately: site fee (0 to 2%) and creator share (0 to 0.5%).
- [ ] Check Raydium's current LaunchLab terms, protocol fees and audit reports, and what happens at graduation for a third-party platform.
- [ ] Test claiming fees at `/#/admin` (or `npm run ll-fees` on devnet).
- [ ] Test graduation end to end (see below) on devnet.

## 4. Infrastructure
- [ ] Paid RPC (Helius Developer is $49 per month). Server and browser get separate keys; restrict the browser key by domain.
- [ ] Postgres instead of the JSON file store, with backups.
- [ ] HTTPS, domain, strict CORS, a trusted-proxy setting so rate limits see real visitor IPs.
- [ ] Hosting with logs, error alerts, uptime monitoring.
- [ ] Paid Pinata plan, or your own IPFS pinning.
- [x] Mainnet support is in the code; follow `docs/MAINNET.md` for the steps and env vars (`VITE_CLUSTER=mainnet-beta`, `SOLANA_CLUSTER`, `MARKET_MODE=live`).
- [ ] Set `LLM_DAILY_LIMIT` against real cost.

## 5. Security review
- [ ] Third-party review of the server and the launch/trade flow. (No curve audit needed if you stay on Raydium's audited LaunchLab program.)
- [ ] Optional bug bounty.

## 6. Rollout
1. Mainnet beta: allowlisted wallets, tiny limits, watch closely.
2. Fix what breaks. Re-check costs and abuse.
3. Open up gradually.

## Testing graduation on devnet
LaunchLab's graduation size is set by Raydium's curve settings (about 85 SOL of buys on the default config), so on devnet you need a few faucet drops or several wallets.
1. Launch a coin and buy until the progress bar reaches 100%.
2. LaunchLab moves the coin to a Raydium pool. Check the coin page afterwards: it should say the coin moved to a DEX.
3. Look at the new pool on Raydium (devnet) and confirm the liquidity was burned/locked as set when the platform was created.
