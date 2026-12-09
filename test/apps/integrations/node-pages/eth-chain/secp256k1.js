// The public key a secp256k1 signature recovers to, written on BigInt with nothing imported, for the node page that takes signed transactions and has to say who sent each. It is
// slow and not constant-time, which a node that holds no key does not need. Everything is on `window.fixtureSecp`; it reads the helpers of `window.fixtureEthereum` (ethereum.js).
(() => {
const { bytesOfHex, concat, integerOf } = window.fixtureEthereum
const P = 2n ** 256n - 2n ** 32n - 977n
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n]

const mod = (value, modulus) => ((value % modulus) + modulus) % modulus

/** The inverse of `value` modulo the prime `modulus`, by the extended Euclidean algorithm. */
function invert (value, modulus) {
  let [oldRemainder, remainder] = [mod(value, modulus), modulus]
  let [oldFactor, factor] = [1n, 0n]
  while (remainder !== 0n) {
    const quotient = oldRemainder / remainder;
    [oldRemainder, remainder] = [remainder, oldRemainder - quotient * remainder];
    [oldFactor, factor] = [factor, oldFactor - quotient * factor]
  }
  return mod(oldFactor, modulus)
}

function power (base, exponent, modulus) {
  let result = 1n
  for (let b = base % modulus, e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % modulus
    b = (b * b) % modulus
  }
  return result
}

/** The sum of two points of the curve, each `[x, y]` or null for the point at infinity. */
function add (left, right) {
  if (left === null) return right
  if (right === null) return left
  const [x1, y1] = left
  const [x2, y2] = right
  let slope
  if (x1 === x2) {
    if (mod(y1 + y2, P) === 0n) return null
    slope = mod(3n * x1 * x1 * invert(2n * y1, P), P)
  } else {
    slope = mod((y2 - y1) * invert(x2 - x1, P), P)
  }
  const x3 = mod(slope * slope - x1 - x2, P)
  return [x3, mod(slope * (x1 - x3) - y1, P)]
}

function multiply (point, scalar) {
  let result = null
  let addend = point
  for (let rest = scalar; rest > 0n; rest >>= 1n) {
    if (rest & 1n) result = add(result, addend)
    addend = add(addend, addend)
  }
  return result
}

/**
 * The uncompressed public key (65 bytes) that signed `hash` (32 bytes) with `r` and `s` (BigInt) and the recovery id `recovery` (0 to 3), or null when the signature
 * is none of a point of the curve.
 */
function recoverPublicKey (hash, r, s, recovery) {
  if (!(hash instanceof Uint8Array) || hash.length !== 32 || r <= 0n || r >= N || s <= 0n || s >= N || !(recovery >= 0 && recovery <= 3)) return null
  const x = (recovery & 2) === 0 ? r : r + N
  if (x >= P) return null
  const squared = mod(x ** 3n + 7n, P)
  let y = power(squared, (P + 1n) / 4n, P)
  if (mod(y * y, P) !== squared) return null
  if (Number(y & 1n) !== (recovery & 1)) y = P - y
  const rInverse = invert(r, N)
  const key = add(multiply(G, mod(-integerOf(hash) * rInverse, N)), multiply([x, y], mod(s * rInverse, N)))
  if (key === null) return null
  const wide = (value) => bytesOfHex(value.toString(16).padStart(64, '0'))
  return concat(Uint8Array.of(4), wide(key[0]), wide(key[1]))
}

window.fixtureSecp = { recoverPublicKey }
})()
