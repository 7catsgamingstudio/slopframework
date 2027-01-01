// The Ed25519 JWT ("EdDSA") the identity server signs and game servers verify
// offline (Go: server/auth).
import crypto from 'node:crypto';

/** @typedef {{sub: string, name: string, aud: string, iat: number, exp: number}} Claims */

const b64 = (/** @type {string|Uint8Array} */ v) => Buffer.from(v).toString('base64url');
const HEADER = b64('{"alg":"EdDSA","typ":"JWT"}');

/** Create a compact JWT. @param {crypto.KeyObject} privateKey @param {Partial<Claims>} claims */
export function sign(privateKey, claims) {
  const signing = `${HEADER}.${b64(JSON.stringify(claims))}`;
  return `${signing}.${b64(crypto.sign(null, Buffer.from(signing), privateKey))}`;
}

/**
 * Check signature, expiry and (if aud is given) audience. Throws on failure.
 * @param {crypto.KeyObject} publicKey @param {string} token @param {string} [aud] @param {number} [nowMs]
 * @returns {Claims}
 */
export function verify(publicKey, token, aud, nowMs = Date.now()) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  /** @param {string} s */
  const json = (s) => {
    try {
      const v = JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
      if (v && typeof v === 'object') return v;
    } catch { /* malformed */ }
    throw new Error('auth: malformed token');
  };
  if (parts.length !== 3 || json(parts[0]).alg !== 'EdDSA') throw new Error('auth: malformed token');
  const sig = Buffer.from(parts[2], 'base64url');
  if (sig.length !== 64 || !crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, sig)) {
    throw new Error('auth: bad signature');
  }
  const c = json(parts[1]);
  if (typeof c.sub !== 'string' || !c.sub) throw new Error('auth: malformed token');
  if (!(Math.floor(nowMs / 1000) < c.exp)) throw new Error('auth: token expired');
  if (aud && c.aud !== aud) throw new Error('auth: wrong audience');
  return { ...c, name: String(c.name ?? '') };
}

/** The base64url form served at /id/api/pubkey. @param {crypto.KeyObject} publicKey @returns {string} */
export function encodePublicKey(publicKey) { return /** @type {string} */ (publicKey.export({ format: 'jwk' }).x); }

/** @param {string} s base64url public key */
export function decodePublicKey(s) {
  if (typeof s !== 'string' || Buffer.from(s, 'base64url').length !== 32) throw new Error('auth: invalid public key');
  return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: s }, format: 'jwk' });
}
