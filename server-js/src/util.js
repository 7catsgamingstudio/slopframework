// Small things shared by the server modules.
import { performance } from 'node:perf_hooks';

/** @typedef {{info: (msg: string, data?: object) => void, warn: (msg: string, data?: object) => void, error: (msg: string, data?: object) => void}} Logger */

/** Server time in unix ms, the clock clients sync to. It never jumps when the system clock is adjusted. */
export const now = () => performance.timeOrigin + performance.now();

/** @param {Logger|undefined} out @param {object} base fields added to every line @returns {Logger} */
export function makeLogger(out, base) {
  const line = (/** @type {'info'|'warn'|'error'} */ level) => (/** @type {string} */ msg, data = {}) => {
    const fields = { ...base, ...data };
    if (out) { out[level](msg, fields); return; }
    const text = Object.entries(fields).map(([k, v]) => `${k}=${v instanceof Error ? v.stack || v.message : typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ');
    console.error(`${new Date().toISOString()} ${level.toUpperCase()} ${msg} ${text}`);
  };
  return { info: line('info'), warn: line('warn'), error: line('error') };
}

/** Errors that mean a bug in the game rather than a refusal meant for the client. @param {any} e */
const isBug = (e) => !(e instanceof Error) || e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError;

/** What to tell a client about a failure; bugs are logged, not sent. @param {any} e @param {Logger} log @param {string} what @returns {Error} */
export function clientError(e, log, what) {
  if (!isBug(e)) return e;
  log.error('handler failed', { what, err: e });
  return new Error('internal error');
}

/** Runs an RPC; the promise rejects with an error fit for the client. @param {() => any} fn @param {Logger} log @param {string} method */
export function callRPC(fn, log, method) {
  let v;
  try { v = fn(); } catch (e) { return Promise.reject(clientError(e, log, method)); }
  return Promise.resolve(v).catch((e) => { throw clientError(e, log, method); });
}
