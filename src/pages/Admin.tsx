import { useCallback, useEffect, useState } from 'react';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import { PublicKey } from '@solana/web3.js';
import { PlatformConfig } from '@raydium-io/raydium-sdk-v2';
import { CLUSTER, PLATFORM_ID, explorerTx } from '../config';
import { checkAdminToken, listCoins } from '../lib/api';
import { claimCreatorFees, claimPlatformFees, createPlatform, creatorFees, platformAddressFor, platformFees, platformPoolFees, poolDiagnostics, updatePlatformFee, type PoolDiag, type PoolFee } from '../lib/launchlab';

// Two jobs, both signed in the browser with any wallet Phantom supports (a Ledger too), so no key file ever sits on a server:
//  1. one-time setup of Pawpad's own Raydium LaunchLab platform, which makes the site's trading fee go to your wallet
//  2. claiming that fee, and any creator fee a wallet has earned
const KEY = 'pp-admin-token';

// Shows nothing until the server accepts ADMIN_TOKEN. The token is kept for this browser tab only.
export default function Admin() {
  const [unlocked, setUnlocked] = useState(false);
  const [checking, setChecking] = useState(true);
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');

  const unlock = useCallback(async (t: string) => {
    setErr('');
    setChecking(true);
    try {
      await checkAdminToken(t);
      try {
        sessionStorage.setItem(KEY, t);
      } catch {
        /* the page still works, it just asks again next time */
      }
      setUnlocked(true);
    } catch (e) {
      try {
        sessionStorage.removeItem(KEY);
      } catch {
        /* ignore */
      }
      setErr(e instanceof Error ? e.message : 'Could not check the token.');
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    let saved = '';
    try {
      saved = sessionStorage.getItem(KEY) || '';
    } catch {
      /* ignore */
    }
    if (saved) void unlock(saved);
    else setChecking(false);
  }, [unlock]);

  if (unlocked) return <AdminPanel />;
  return (
    <div className="wrap narrow page">
      <h2>Admin</h2>
      <p className="muted">This page is locked. Enter the admin token to continue.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) void unlock(token.trim());
        }}
      >
        <div className="field">
          <label htmlFor="at">Admin token</label>
          <input id="at" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        </div>
        <button className="btn primary" disabled={checking || !token.trim()}>
          {checking ? 'Checking…' : 'Unlock'}
        </button>
      </form>
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  );
}

function AdminPanel() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [msg, setMsg] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [owner, setOwner] = useState(''); // the platform's claim wallet, read from the chain
  const [platformFeePct, setPlatformFeePct] = useState<number | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null); // platform vault
  const [diag, setDiag] = useState<PoolDiag[]>([]);
  const [poolFees, setPoolFees] = useState<PoolFee[]>([]); // fees still inside each coin's pool
  const [mine, setMine] = useState<number | null>(null);
  const [made, setMade] = useState('');
  const [feePct, setFeePct] = useState('1');
  const [creatorPct, setCreatorPct] = useState('0');
  const [newFee, setNewFee] = useState('');
  const [name, setName] = useState('Pawpad');

  const me = wallet.publicKey?.toBase58() ?? '';
  const poolTotal = poolFees.reduce((a, f) => a + f.sol, 0);
  const allowed = !!me && (!owner || me === owner);

  const load = useCallback(async () => {
    setMsg('');
    try {
      if (PLATFORM_ID) {
        const info = await connection.getAccountInfo(new PublicKey(PLATFORM_ID));
        if (!info) throw new Error('The platform account was not found on this network. Check VITE_PLATFORM_ID and the network.');
        const cfg = PlatformConfig.decode(info.data);
        setOwner(cfg.platformClaimFeeWallet.toBase58());
        setPlatformFeePct(Number(cfg.feeRate.toString()) / 10_000);
        setWaiting(await platformFees(connection));
        const pools = (await listCoins().catch(() => [])).map((c) => c.pool).filter((p): p is string => !!p);
        setPoolFees(await platformPoolFees(connection, pools));
        setDiag(await poolDiagnostics(connection, pools));
      }
      if (wallet.publicKey) setMine(await creatorFees(connection, wallet.publicKey));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not load fees.');
    }
  }, [connection, wallet.publicKey]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(what: () => Promise<string>, done: (s: string) => string) {
    setBusy(true);
    setMsg('');
    setLink('');
    try {
      const out = await what();
      setMsg(done(out));
      if (/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(out)) setLink(explorerTx(out));
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'That did not go through.');
    } finally {
      setBusy(false);
    }
  }

  const setup = () =>
    run(
      async () => {
        const id = await createPlatform(connection, wallet, {
          feeBps: Number(feePct) * 100, creatorFeeBps: Number(creatorPct) * 100, name: name.trim() || 'Pawpad', web: window.location.origin, img: `${window.location.origin}/favicon.svg`,
        });
        setMade(id);
        return id;
      },
      () => 'Platform ready.',
    );

  return (
    <div className="wrap page">
      <h2>Fees</h2>
      {!wallet.publicKey && <p className="muted">Connect your wallet.</p>}

      {!PLATFORM_ID && wallet.publicKey && (
        <>
          <p>
            This site has no platform yet, so coins launch as plain tokens and nothing earns fees. Creating one is a one-time step on {CLUSTER}. The
            platform belongs to the wallet you connect now, and its fee is paid to that same wallet.
          </p>
          <div className="field">
            <label htmlFor="pn">Platform name</label>
            <input id="pn" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="pf">Site fee on every trade (%)</label>
            <input id="pf" inputMode="decimal" value={feePct} onChange={(e) => setFeePct(e.target.value)} />
            <span className="muted small">0 to 2. Raydium adds its own protocol fee on top.</span>
          </div>
          <div className="field">
            <label htmlFor="pc">Creator fee (%)</label>
            <input id="pc" inputMode="decimal" value={creatorPct} onChange={(e) => setCreatorPct(e.target.value)} />
            <span className="muted small">0 to 0.5. Paid to the coin's creator.</span>
          </div>
          <p className="muted small">The platform address for this wallet will be {platformAddressFor(wallet.publicKey).toBase58()}.</p>
          <button className="btn primary" disabled={busy} onClick={setup}>
            {busy ? 'Creating…' : 'Create platform'}
          </button>
        </>
      )}

      {made && (
        <p className="success" role="status">
          Your platform address is <b className="mono">{made}</b>. Put it in <code>VITE_PLATFORM_ID</code> and <code>PLATFORM_ID</code>, then redeploy (the VITE_ one is read at build time).
        </p>
      )}

      {PLATFORM_ID && wallet.publicKey && !allowed && (
        <p className="muted">
          This wallet cannot claim the site's fee. The platform's claim wallet is <span className="mono">{owner}</span>. Connect that wallet to claim.
        </p>
      )}
      {PLATFORM_ID && allowed && (
        <>
          <p>
            Site fee waiting: <b className="mono">{waiting === null ? '…' : (waiting + poolTotal).toFixed(6)} SOL</b>
          </p>
          <p className="muted small">
            {(waiting ?? 0).toFixed(6)} SOL in the platform vault, {poolTotal.toFixed(6)} SOL still inside {poolFees.length} coin pool{poolFees.length === 1 ? '' : 's'}.
            {platformFeePct !== null && <> Your site fee is set to {platformFeePct}%.</>}
          </p>
          <details className="small">
            <summary>Details for troubleshooting</summary>
            <p className="muted">Platform: <span className="mono addr">{PLATFORM_ID}</span></p>
            <p className="muted">Coins on this site with a pool: {diag.length}</p>
            <ul className="checks">
              {diag.map((d) => (
                <li key={d.pool} className="mono small" style={{ display: 'block' }}>
                  {d.pool.slice(0, 6)}…{d.pool.slice(-4)} · {!d.found ? 'pool not found on this network' : `${d.onOurPlatform ? 'our platform' : 'OTHER platform ' + d.platform.slice(0, 6)} · status ${d.status} · raised ${d.raisedSol.toFixed(4)} SOL · platform fee held ${d.platformFeeSol.toFixed(6)} · protocol fee held ${d.protocolFeeSol.toFixed(6)}`}
                </li>
              ))}
            </ul>
          </details>
          <button
            className="btn primary"
            disabled={busy || (waiting ?? 0) + poolTotal <= 0}
            onClick={() => run(() => claimPlatformFees(connection, wallet, poolFees.map((f) => f.pool)), () => 'Claimed the site fee.')}
          >
            {busy ? 'Claiming…' : 'Claim site fee'}
          </button>
        </>
      )}

      {PLATFORM_ID && allowed && (
        <div className="field">
          <label htmlFor="nf">Change the site fee (%)</label>
          <div className="row2" style={{ gridTemplateColumns: '120px auto', alignItems: 'center' }}>
            <input id="nf" inputMode="decimal" value={newFee} placeholder={platformFeePct !== null ? String(platformFeePct) : ''} onChange={(e) => setNewFee(e.target.value.replace(/[^0-9.]/g, ''))} />
            <button
              className="btn"
              disabled={busy || newFee === '' || !(Number(newFee) >= 0 && Number(newFee) <= 2)}
              onClick={() => run(() => updatePlatformFee(connection, wallet, Number(newFee) * 100), () => `Site fee changed to ${Number(newFee)}% for new trades.`).then(() => setNewFee(''))}
            >
              Update fee
            </button>
          </div>
          <span className="muted small">0 to 2%. Applies to trades from now on; fees already earned are not affected. Only the wallet that created the platform can sign this.</span>
        </div>
      )}

      {wallet.publicKey && PLATFORM_ID && (
        <>
          <p>
            Creator fee waiting for this wallet: <b className="mono">{mine === null ? '…' : mine.toFixed(6)} SOL</b>
          </p>
          <button className="btn" disabled={busy || !mine} onClick={() => run(() => claimCreatorFees(connection, wallet), () => 'Claimed your creator fee.')}>
            Claim creator fee
          </button>
        </>
      )}

      {msg && <p className="status" role="status">{msg}</p>}
      {link && <p className="small"><a href={link} target="_blank" rel="noreferrer">View transaction</a></p>}
    </div>
  );
}
