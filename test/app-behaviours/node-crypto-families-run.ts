// Bundled against the shim by ./e2e-app-node-crypto-families.test.ts into the fixture app's page, web Worker and
// thread scripts: a Node program that signs, verifies, derives and agrees a secret with every family of key `crypto` has.
// What it signs and what it derives goes back as hex for the spec to check with Node itself.
import * as crypto from 'crypto'
import { Buffer } from 'buffer'

export interface Input {
  readonly message: string
  /** The other side's public key of each agreement, as Node wrote it: SPKI PEM, and the finite-field one as hex. */
  readonly peers: Readonly<Record<string, string>>
  readonly dhPeer: string
  readonly kemPeer: string
  /** A DSA private key Node made, as PKCS#8 PEM: `crypto` generates none here. */
  readonly dsaKey: string
}

export interface Results {
  readonly signatures: Record<string, { publicPem: string, signature: string, verifies: boolean, changedVerifies: boolean } | { error: string }>
  readonly derived: Record<string, string>
  readonly agreed: Record<string, { publicPem: string, secret: string } | { error: string }>
  readonly dh: { publicKey: string, secret: string, secretType: string } | { error: string }
  readonly kem: { ciphertext: string, secret: string } | { error: string }
}

type Kind = [name: string, type: string, options: Record<string, unknown>, digest: string | null]
const SIGNING: Kind[] = [
  ['rsa', 'rsa', { modulusLength: 2048 }, 'sha256'],
  ['rsa-pss', 'rsa-pss', { modulusLength: 2048, hashAlgorithm: 'sha256', mgf1HashAlgorithm: 'sha256', saltLength: 32 }, 'sha256'],
  ['prime256v1', 'ec', { namedCurve: 'prime256v1' }, 'sha256'],
  ['secp384r1', 'ec', { namedCurve: 'secp384r1' }, 'sha384'],
  ['secp521r1', 'ec', { namedCurve: 'secp521r1' }, 'sha512'],
  ['secp256k1', 'ec', { namedCurve: 'secp256k1' }, 'sha256'],
  ['ed25519', 'ed25519', {}, null],
  ['ed448', 'ed448', {}, null],
  ['dsa', 'dsa', {}, 'sha256'],
  ['ml-dsa-65', 'ml-dsa-65', {}, null],
  ['slh-dsa-sha2-128f', 'slh-dsa-sha2-128f', {}, null]
]

const attempt = <T>(run: () => T): T | { error: string } => { try { return run() } catch (error) { return { error: String(error) } } }
const pem = (key: crypto.KeyObject): string => key.export({ type: 'spki', format: 'pem' }) as string
const hex = (bytes: ArrayBuffer | Uint8Array): string => Buffer.from(bytes as Uint8Array).toString('hex')
const make = (type: string, options: Record<string, unknown>): crypto.KeyPairKeyObjectResult => crypto.generateKeyPairSync(type as 'ed25519', options as never) as unknown as crypto.KeyPairKeyObjectResult

export function run ({ message, peers, dhPeer, kemPeer, dsaKey }: Input): Results {
  const bytes = Buffer.from(message)
  const signatures: Results['signatures'] = {}
  for (const [name, type, options, digest] of SIGNING) {
    signatures[name] = attempt(() => {
      const given = type === 'dsa' ? crypto.createPrivateKey(dsaKey) : undefined
      const pair = given === undefined ? make(type, options) : { privateKey: given, publicKey: crypto.createPublicKey(given) }
      const signature = crypto.sign(digest, bytes, pair.privateKey)
      return { publicPem: pem(pair.publicKey), signature: hex(signature), verifies: crypto.verify(digest, bytes, pair.publicKey, signature), changedVerifies: crypto.verify(digest, Buffer.from(`${message}!`), pair.publicKey, signature) }
    })
  }
  const derived: Record<string, string> = {}
  const derive = (name: string, value: () => ArrayBuffer | Uint8Array): void => {
    const out = attempt(() => hex(value()))
    derived[name] = typeof out === 'string' ? out : out.error
  }
  derive('pbkdf2', () => crypto.pbkdf2Sync(message, 'salt', 1000, 32, 'sha256'))
  derive('hkdf', () => crypto.hkdfSync('sha384', message, 'salt', 'info', 32))
  derive('scrypt', () => crypto.scryptSync(message, 'salt', 32))
  derive('argon2id', () => (crypto as unknown as { argon2Sync: (a: string, o: object) => Uint8Array }).argon2Sync('argon2id', { message, nonce: '0123456789abcdef', parallelism: 1, tagLength: 32, memory: 64, passes: 2 }))
  derive('hmac', () => crypto.createHmac('sha512', 'salt').update(message).digest())

  const agreed: Results['agreed'] = {}
  for (const [name, peer] of Object.entries(peers)) {
    agreed[name] = attempt(() => {
      const theirs = crypto.createPublicKey(peer)
      const type = theirs.asymmetricKeyType as string
      const pair = make(type, type === 'ec' ? { namedCurve: theirs.asymmetricKeyDetails?.namedCurve } : {})
      return { publicPem: pem(pair.publicKey), secret: hex(crypto.diffieHellman({ privateKey: pair.privateKey, publicKey: theirs })) }
    })
  }
  const dh = attempt(() => {
    const own = crypto.getDiffieHellman('modp14')
    own.generateKeys()
    // Node answers a string here; what was answered is said, and the bytes go back as hex either way.
    const secret = own.computeSecret(dhPeer, 'hex', 'hex') as string | Uint8Array
    return { publicKey: own.getPublicKey('hex'), secret: typeof secret === 'string' ? secret : hex(secret), secretType: typeof secret }
  })
  const kem = attempt(() => {
    const { sharedKey, ciphertext } = (crypto as unknown as { encapsulate: (key: crypto.KeyObject) => { sharedKey: Uint8Array, ciphertext: Uint8Array } }).encapsulate(crypto.createPublicKey(kemPeer))
    return { ciphertext: hex(ciphertext), secret: hex(sharedKey) }
  })
  return { signatures, derived, agreed, dh, kem }
}
