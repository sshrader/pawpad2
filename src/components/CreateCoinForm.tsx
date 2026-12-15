import { useEffect, useRef, useState } from 'react';
import { useConnection, useWallet } from '@solana/wallet-adapter-react';
import { CURVE_ON, IS_MAINNET, MAX_DEV_BUY_SOL, MIN_SOL_TO_LAUNCH, MIN_SOL_TO_LAUNCH_CURVE, explorerAddress, explorerTx } from '../config';
import { createCoin } from '../lib/createCoin';
import { createCoinOnCurve } from '../lib/launchlab';
import { registerCoin, uploadMetadata, type Coin, type UploadResult } from '../lib/api';
import { voiceLabel } from '../lib/pets';
import { href } from '../router';
import { PLATFORMS, platformUrl } from '../lib/platforms';

type Phase = 'idle' | 'uploading' | 'signing' | 'confirming' | 'registering' | 'done';

const PHASE_TEXT: Record<Phase, string> = {
  idle: '',
  uploading: 'Uploading image and metadata…',
  signing: 'Approve the transaction in your wallet…',
  confirming: 'Waiting for the network to confirm…',
  registering: 'Verifying on chain and pairing your pet…',
  done: '',
};

function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/reject|denied|cancel/i.test(msg)) return 'You declined the transaction in your wallet. Nothing was created.';
  if (/insufficient|0x1\b|debit an account/i.test(msg)) return IS_MAINNET ? 'Not enough SOL in this wallet. Add some SOL, then try again.' : 'Not enough SOL in this wallet. Use Get test SOL, then try again.';
  return msg;
}

export default function CreateCoinForm({ balance, onCreated }: { balance: number | null; onCreated: (c: Coin) => void }) {
  const { connection } = useConnection();
  const wallet = useWallet();

  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [symbolTouched, setSymbolTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [website, setWebsite] = useState('');
  const [twitter, setTwitter] = useState('');
  const [telegram, setTelegram] = useState('');
  const [platform, setPlatform] = useState<string>(() => {
    try {
      return localStorage.getItem('pp-platform') || 'site';
    } catch {
      return 'site';
    }
  });
  const [devBuyOn, setDevBuyOn] = useState(false);
  const [devBuy, setDevBuy] = useState('0.1');
  const [image, setImage] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [created, setCreated] = useState<Coin | null>(null);
  const doneBox = useRef<HTMLDivElement>(null);
  const [storage, setStorage] = useState<UploadResult['storage'] | null>(null);

  // Bring the success box into view once, right after a launch.
  useEffect(() => {
    if (created) doneBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [created]);

  useEffect(() => {
    if (!image) return setPreview(null);
    const url = URL.createObjectURL(image);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const busy = phase !== 'idle' && phase !== 'done';

  function onName(v: string) {
    setName(v);
    if (!symbolTouched) setSymbol(v.replace(/[^a-z0-9]/gi, '').slice(0, 10).toUpperCase());
  }

  function onImage(f: File | null) {
    setError('');
    if (f && f.size > 2 * 1024 * 1024) {
      setImage(null);
      return setError('Image must be under 2 MB.');
    }
    setImage(f);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setCreated(null);
    if (!wallet.publicKey) return setError('Connect your wallet first.');
    if (!name.trim()) return setError('Give your coin a name.');
    if (!/^[A-Z0-9]{2,10}$/.test(symbol)) return setError('Ticker must be 2-10 letters or numbers.');
    if (!image) return setError('Choose an image for your coin.');
    const devBuySol = CURVE_ON && devBuyOn ? Number(devBuy) : 0;
    if (devBuyOn && CURVE_ON && !(devBuySol >= 0.01 && devBuySol <= MAX_DEV_BUY_SOL)) {
      return setError(`The dev buy must be between 0.01 and ${MAX_DEV_BUY_SOL} SOL.`);
    }
    const need = (CURVE_ON ? MIN_SOL_TO_LAUNCH_CURVE : MIN_SOL_TO_LAUNCH) + devBuySol;
    if (balance !== null && balance < need) {
      return setError(`You need about ${need} SOL to launch.${IS_MAINNET ? '' : ' Use Get test SOL first.'}`);
    }

    try {
      setPhase('uploading');
      const up = await uploadMetadata({ name: name.trim(), symbol, description: description.trim(), website: website.trim(), twitter: twitter.trim(), telegram: telegram.trim(), image, creator: wallet.publicKey.toBase58() });
      setStorage(up.storage);

      const launch = CURVE_ON ? createCoinOnCurve : createCoin;
      const res = await launch(
        connection,
        wallet,
        { name: name.trim(), symbol, uri: up.metadataUri, devBuySol },
        (stage: 'signing' | 'confirming') => setPhase(stage),
      );
      const { mint, signature } = res;
      const buyError = (res as { buyError?: string }).buyError;

      setPhase('registering');
      const coin = await registerCoin({ mint, signature, creator: wallet.publicKey.toBase58(), uploadId: up.uploadId });
      setCreated(coin);
      if (buyError) setError(`Your coin was created, but the first buy did not go through: ${buyError}`);
      const ext = platformUrl(platform, coin.mint, coin.pool);
      if (ext) window.open(ext, '_blank', 'noopener');
      setPhase('done');
      onCreated(coin);
      setName('');
      setSymbol('');
      setSymbolTouched(false);
      setDescription('');
      setWebsite('');
      setTwitter('');
      setTelegram('');
      setDevBuyOn(false);
      setImage(null);
    } catch (err) {
      setPhase('idle');
      setError(friendlyError(err));
    }
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h3>New coin</h3>

      <div className="field">
        <label htmlFor="img">Coin image</label>
        <div className="imgrow">
          <div className="imgprev">{preview ? <img src={preview} alt="Preview of your coin" /> : <span className="muted">No image</span>}</div>
          <input id="img" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => onImage(e.target.files?.[0] ?? null)} />
        </div>
      </div>

      <div className="row2">
        <div className="field">
          <label htmlFor="name">Name</label>
          <input id="name" value={name} maxLength={32} placeholder="Midnight Zoomies" onChange={(e) => onName(e.target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="symbol">Ticker</label>
          <input
            id="symbol"
            className="mono"
            value={symbol}
            maxLength={10}
            placeholder="ZOOM"
            onChange={(e) => {
              setSymbolTouched(true);
              setSymbol(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase());
            }}
            autoComplete="off"
          />
        </div>
      </div>

      <div className="field">
        <label htmlFor="desc">Description</label>
        <textarea id="desc" value={description} maxLength={280} rows={3} placeholder="What is this coin about?" onChange={(e) => setDescription(e.target.value)} />
      </div>

      <div className="row2">
        <div className="field">
          <label htmlFor="tw">X / Twitter <span className="muted">(optional)</span></label>
          <input id="tw" className="in" type="text" value={twitter} maxLength={100} placeholder="@yourcoin or x.com/yourcoin" onChange={(e) => setTwitter(e.target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="tg">Telegram <span className="muted">(optional)</span></label>
          <input id="tg" className="in" type="text" value={telegram} maxLength={100} placeholder="t.me/yourcoin" onChange={(e) => setTelegram(e.target.value)} autoComplete="off" />
        </div>
      </div>

      <div className="field">
        <label htmlFor="web">Website <span className="muted">(optional)</span></label>
        <input id="web" className="in" type="text" value={website} maxLength={200} placeholder="https://yourcoin.xyz" onChange={(e) => setWebsite(e.target.value)} autoComplete="off" />
      </div>

      {CURVE_ON && (
        <div className="field devbuy">
          <label className="check">
            <input type="checkbox" checked={devBuyOn} onChange={(e) => setDevBuyOn(e.target.checked)} /> First buy at launch <span className="muted">(optional)</span>
          </label>
          {devBuyOn && (
            <>
              <div className="row2">
                <input className="in" type="number" min={0.01} max={MAX_DEV_BUY_SOL} step={0.01} value={devBuy} onChange={(e) => setDevBuy(e.target.value)} aria-label="Dev buy in SOL" />
                <span className="muted small">SOL, up to {MAX_DEV_BUY_SOL}</span>
              </div>
              <p className="muted small">
                Raydium puts your buy in the same transaction that creates the pool when it fits, so nobody can buy before you. If it does not fit, your buy is a second transaction right after, and a bot could get in between. It moves the price up the curve like any buy, and the size is shown publicly on your coin page.
              </p>
            </>
          )}
        </div>
      )}

      {!CURVE_ON && (
        <div className="field devbuy">
          <label className="check">
            <input type="checkbox" disabled /> First buy at launch <span className="muted">(needs the bonding curve)</span>
          </label>
          <p className="muted small">The first buy happens at pool creation, so it only works once the Raydium platform is set up. Open <code>/#/admin</code> with your wallet to create it, then put its address in <code>.env</code> as PLATFORM_ID and VITE_PLATFORM_ID, and restart.</p>
        </div>
      )}

      <div className="field">
        <label htmlFor="plat">After launch, open my coin on</label>
        <select
          id="plat"
          className="in"
          value={platform}
          onChange={(e) => {
            setPlatform(e.target.value);
            try {
              localStorage.setItem('pp-platform', e.target.value);
            } catch {
              /* ignore */
            }
          }}
        >
          {PLATFORMS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </div>

      <ul className="checks">
        {CURVE_ON ? (
          <>
            <li>Trades on a bonding curve from the first second</li>
            <li>Supply: 1,000,000,000 (6 decimals), held by the curve</li>
            <li>Moves to a Raydium DEX pool when the curve fills</li>
          </>
        ) : (
          <>
            <li>Mint authority revoked</li>
            <li>Freeze authority revoked</li>
            <li>Metadata locked (immutable)</li>
            <li>Supply: 1,000,000,000 (6 decimals)</li>
          </>
        )}
      </ul>

      {busy && <p className="status" role="status">{PHASE_TEXT[phase]}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <button className="btn primary wide" type="submit" disabled={busy || !wallet.publicKey}>
        {wallet.publicKey ? 'Launch coin' : 'Connect a wallet to launch'}
      </button>

      {created && (
        <div className="success launched" role="status" ref={doneBox}>
          <p className="launched-title">
            <b>{created.name}</b> (${created.symbol}) is live!
          </p>
          <p>
            Your pet is <b>{created.cat.name}</b>, a {created.cat.breed.toLowerCase()} with a {voiceLabel(created.cat.voice).toLowerCase()} voice.
          </p>
          <a className="btn primary big" href={href.coin(created.mint)}>
            Go to your coin page →
          </a>
          {platformUrl(platform, created.mint, created.pool) && (
            <a className="btn" href={platformUrl(platform, created.mint, created.pool)!} target="_blank" rel="noreferrer">
              Open on {PLATFORMS.find((p) => p.id === platform)?.label} →
            </a>
          )}
          <p className="links mono">
            <a href={explorerAddress(created.mint)} target="_blank" rel="noreferrer">View token</a>
            <a href={explorerTx(created.signature)} target="_blank" rel="noreferrer">View transaction</a>
          </p>
          {storage === 'local' && (
            <p className="muted small">
              Local storage mode: the token exists, but its image link points at your own computer, so wallets and explorers
              will not show the picture. Add a Pinata key in .env to fix that.
            </p>
          )}
        </div>
      )}
    </form>
  );
}
