// Some Solana libraries expect Node's Buffer and process to exist in the browser.
// The trailing slash matters: 'buffer' alone resolves to Node's built-in module, which Vite
// strips out for the browser. 'buffer/' loads the npm package of the same name.
import { Buffer } from 'buffer/index.js';

const g = globalThis as unknown as { Buffer?: typeof Buffer; process?: unknown };
if (!g.Buffer) g.Buffer = Buffer;
if (!g.process) g.process = { env: {}, browser: true, version: '', nextTick: (f: (...a: unknown[]) => void, ...a: unknown[]) => queueMicrotask(() => f(...a)) };
