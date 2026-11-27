// A small secp256k1 with BIP-340 Schnorr signatures, ECDSA public keys and ECDSA signatures of a digest on BigInt, for a fixture Account that keeps its keys in its own page. It is
// slow and not constant-time; a fixture holding a key that guards nothing needs neither. Nothing here is imported from the browser.
(() => {
const P = 2n ** 256n - 2n ** 32n - 977n
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n
const G = [0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n, 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n]

const mod = (a, m = P) => ((a % m) + m) % m

function inverse (a, m = P) {
  let [low, high, lm, hm] = [mod(a, m), m, 1n, 0n]
  while (low > 1n) {
    const ratio = high / low
    ;[lm, hm, low, high] = [hm - lm * ratio, lm, high - low * ratio, low]
  }
  return mod(lm, m)
}

function add (p, q) {
  if (p === null) return q
  if (q === null) return p
  const [x1, y1] = p
  const [x2, y2] = q
  if (x1 === x2 && mod(y1 + y2) === 0n) return null
  const slope = x1 === x2 ? mod(3n * x1 * x1 * inverse(2n * y1)) : mod((y2 - y1) * inverse(x2 - x1))
  const x3 = mod(slope * slope - x1 - x2)
  return [x3, mod(slope * (x1 - x3) - y1)]
}

function multiply (k, point) {
  let result = null
  let addend = point
  for (let n = k; n > 0n; n >>= 1n) {
    if (n & 1n) result = add(result, addend)
    addend = add(addend, addend)
  }
  return result
}

const toBytes = (n) => Uint8Array.from(n.toString(16).padStart(64, '0').match(/../g), (pair) => parseInt(pair, 16))
const toInt = (bytes) => BigInt('0x' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''))
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length } return out }
const sha256 = async (...parts) => new Uint8Array(await crypto.subtle.digest('SHA-256', concat(...parts)))
const tagged = async (tag, ...parts) => { const hash = await sha256(new TextEncoder().encode(tag)); return await sha256(hash, hash, ...parts) }

/** The x-only public key of a 32-byte secret. */
function schnorrPublicKey (secret) {
  return toBytes(multiply(toInt(secret), G)[0])
}

/** The compressed public key (33 bytes) of a 32-byte secret, as an ECDSA account hands it out. */
function ecdsaPublicKey (secret) {
  const [x, y] = multiply(toInt(secret), G)
  return concat(Uint8Array.of(y % 2n === 0n ? 2 : 3), toBytes(x))
}

/** A BIP-340 signature of the 32-byte `message` with a 32-byte `secret`. */
async function schnorrSign (message, secret) {
  let d = toInt(secret)
  const point = multiply(d, G)
  if (point[1] % 2n === 1n) d = N - d
  const px = toBytes(point[0])
  const t = toBytes(d ^ toInt(await tagged('BIP0340/aux', new Uint8Array(32))))
  let k = mod(toInt(await tagged('BIP0340/nonce', t, px, message)), N)
  if (k === 0n) throw new Error('bad nonce')
  const r = multiply(k, G)
  if (r[1] % 2n === 1n) k = N - k
  const rx = toBytes(r[0])
  const e = mod(toInt(await tagged('BIP0340/challenge', rx, px, message)), N)
  return concat(rx, toBytes(mod(k + e * d, N)))
}

/** An ECDSA signature of a 32-byte `digest` with a 32-byte `secret`: low-S, 65 bytes (r, s, then the recovery id 0 or 1), the nonce derived from both so the same request gets the same answer. */
async function ecdsaSign (digest, secret) {
  const d = toInt(secret)
  const z = toInt(digest)
  for (let counter = 0; counter < 256; counter += 1) {
    const k = mod(toInt(await sha256(secret, digest, Uint8Array.of(counter))), N - 1n) + 1n
    const [rx, ry] = multiply(k, G)
    const r = mod(rx, N)
    if (r === 0n || rx >= N) continue
    let s = mod(inverse(k, N) * (z + r * d), N)
    if (s === 0n) continue
    let recovery = ry % 2n === 0n ? 0 : 1
    if (s > N / 2n) { s = N - s; recovery ^= 1 }
    return concat(toBytes(r), toBytes(s), Uint8Array.of(recovery))
  }
  throw new Error('no nonce')
}

/** A secret derived from a fixed seed and a path, never zero and below the order of the curve. */
async function secretFor (seed, path) {
  const secret = mod(toInt(await sha256(new TextEncoder().encode(`${seed}\n${path}`))), N - 1n) + 1n
  return toBytes(secret)
}

window.fixtureCurve = { ecdsaPublicKey, ecdsaSign, schnorrPublicKey, schnorrSign, secretFor, sha256 }
})()
