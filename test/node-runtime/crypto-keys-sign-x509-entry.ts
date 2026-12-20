// Bundled against the shim by ./e2e-node-crypto.test.ts into the fixture app's page script: what a Node program does with
// `crypto` keys, signatures, certificates and key derivation. It makes key pairs, reads keys that Node wrote (PEM bodies
// below, made with Node 24 and OpenSSL for this case alone: they protect nothing), signs and verifies with them, reads two X.509
// certificates, derives keys from fixed inputs and calls `timingSafeEqual`, `checkPrimeSync` and `crypto.hash`. Every
// answer is the one Node 24 gives.
import * as crypto from 'crypto'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** An error a call threw, as the three things a program tells one from another by. */
interface Thrown { name: string, code: string | undefined, message: string }

interface KeyFacts {
  publicIsKeyObject: boolean
  privateIsKeyObject: boolean
  publicType: string
  privateType: string
  asymmetricKeyType: string | undefined
  details: Record<string, unknown>
  /** The label of the PEM block each key exports as (`PUBLIC KEY`, `PRIVATE KEY`). */
  publicPemLabel: string
  privatePemLabel: string
  /** `createPublicKey(privateKey)` is the public key; a key equals itself, not the other half and not another pair's key. */
  publicFromPrivateEquals: boolean
  equalsItself: boolean
  publicEqualsPrivate: boolean
  equalsAnotherPair: boolean
  /** A signature made with the private key verifies with the public one, not once the message is changed. */
  signature: { length: number, verifies: boolean, tamperedMessageVerifies: boolean }
}

interface CertificateFacts {
  subject: string
  issuer: string
  validFrom: string
  validTo: string
  fingerprint256: string
  serialNumber: string
  subjectAltName: string | undefined
  ca: boolean
  publicKey: { isKeyObject: boolean, type: string, asymmetricKeyType: string | undefined, namedCurve: unknown }
  /** The certificate's DER, the PEM it prints as, and the certificate read back from that DER. */
  rawLength: number
  printsAsItsPem: boolean
  fingerprintAfterDerRoundTrip: string
}

export interface CryptoKeysResults {
  /** Key pairs from `generateKeyPairSync` and `generateKeyPair`, by key type. */
  readonly generated?: Record<string, Outcome<KeyFacts>>
  /** What `generateKeyPair` hands back when the options name an encoding, in place of a `KeyObject`. */
  readonly encoded?: Outcome<{
    pem: { publicType: string, publicLabel: string, privateType: string, privateLabel: string }
    der: { publicIsBuffer: boolean, publicLength: number, privateLength: number }
  }>
  /** Keys read from the PEM Node wrote, and a secret key, with what they export as. */
  readonly imported?: Outcome<{
    ed25519: {
      privateType: string, privateKeyType: string | undefined, publicFromPrivateEquals: boolean
      publicPemEqualsPublic: boolean, spkiDerHex: string, publicJwk: unknown
    }
    ec: {
      privateType: string, asymmetricKeyType: string | undefined, details: unknown
      pkcs8PemIsTheInput: boolean, sec1Body: string, publicJwk: unknown, privateJwkHasD: boolean
      publicSpkiBody: string, publicEqualsPublicFromPrivate: boolean
    }
    secret: {
      type: string, asymmetricKeyType: string | undefined, symmetricKeySize: number | undefined, exportedHex: string
      jwk: unknown, equalsSameBytes: boolean, equalsOtherBytes: boolean
    }
  }>
  /** The errors of a key that is not one, and of an export its kind has no such format for. */
  readonly keyErrors?: Outcome<Record<string, Thrown | 'did not throw'>>
  /** `crypto.sign` and `crypto.verify` with the keys read from PEM, and the answers of a changed message or signature. */
  readonly oneShot?: Outcome<{
    ed25519: { signatureHex: string, verifies: boolean, tamperedMessageVerifies: boolean, tamperedSignatureVerifies: boolean }
    ecdsa: {
      derFirstByte: number, derLengthInRange: boolean, verifies: boolean, tamperedMessageVerifies: boolean, otherDigestVerifies: boolean
      nodeMadeSignatureVerifies: boolean, p1363Length: number, p1363Verifies: boolean, nodeMadeP1363Verifies: boolean
    }
  }>
  /** `createSign` and `createVerify` over the same keys. */
  readonly streaming?: Outcome<{
    ecdsa: { signatureIsBuffer: boolean, verifies: boolean, tamperedMessageVerifies: boolean, nodeMadeSignatureVerifies: boolean, base64Verifies: boolean }
    ed25519WithADigestThrows: boolean
  }>
  /** The certificate Node 24 reads from the fixed PEM, and a root that issued it. */
  readonly certificates?: Outcome<{
    leaf: CertificateFacts
    root: CertificateFacts
    checkHost: Record<string, string | undefined>
    checkIP: Record<string, string | undefined>
    verify: Record<string, boolean>
    checkIssued: Record<string, boolean>
    checkPrivateKey: Record<string, boolean>
    publicKeyEqualsPublicKeyOfItsPrivateKey: boolean
    notACertificate: Thrown | 'did not throw'
  }>
  /** The keys `scryptSync`, `pbkdf2Sync` and `hkdfSync` derive from fixed inputs, as hex. */
  readonly derivations?: Outcome<{
    scrypt: string
    pbkdf2: string
    hkdf: { constructorName: string, byteLength: number, hex: string }
    hkdfOfStrings: string
  }>
  /** `timingSafeEqual`, `checkPrimeSync` and `crypto.hash`, and the errors they throw for a bad argument. */
  readonly helpers?: Outcome<{
    timingSafeEqual: { equal: boolean, different: boolean, lengthError: Thrown | 'did not throw', stringError: Thrown | 'did not throw' }
    checkPrime: Record<string, boolean | Thrown | 'did not throw'>
    hash: { hex: string, base64: string, bufferHex: string, md5OfNothing: string, numberError: Thrown | 'did not throw' }
  }>
  readonly error?: string
}

/** The PKCS#8 body of an Ed25519 private key and of the P-256 private key the leaf certificate holds. */
const ED25519_PKCS8 = 'MC4CAQAwBQYDK2VwBCIEIGtk00k3g2eJGBu4nh8ii53ZNejaSm0dOfgSqRT5H7pv'
const EC_PKCS8 = 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg8XsIk3MuMdRaa+EMMj/6W6DJmbdjhCEXynGhalAalXqhRANCAAStV6QnuBh7vQHYfhQEAUJ3AoLnrvNq4x2yBAGevpjfZhLieq9fvlXMMGVeZT6YQckwWelHi8mtJA4qAH+uzsP/'
/** The SPKI body of the Ed25519 public key. */
const ED25519_SPKI = 'MCowBQYDK2VwAyEA6QkayJ//h+ObIonwsADbN+vvclZGehhKqKWbgEOjm+0='
/** A certificate for the P-256 key above, issued by a root, for `fixture.test` and `*.fixture.test`; and the root's own. */
const LEAF_CERTIFICATE = 'MIIB6DCCAY+gAwIBAgIUYIl7JmUJeonH6bhrDYnupNGf364wCgYIKoZIzj0EAwIwLTEUMBIGA1UECgwLT3Jpdm9uIFRlc3QxFTATBgNVBAMMDEZpeHR1cmUgUm9vdDAgFw0yNjEyMjAyMDUwNTBaGA8yMTI2MTEyNjIwNTA1MFowLTEUMBIGA1UECgwLT3Jpdm9uIFRlc3QxFTATBgNVBAMMDGZpeHR1cmUudGVzdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABK1XpCe4GHu9Adh+FAQBQncCgueu82rjHbIEAZ6+mN9mEuJ6r1++VcwwZV5lPphByTBZ6UeLya0kDioAf67Ow/+jgYowgYcwCQYDVR0TBAIwADALBgNVHQ8EBAMCB4AwLQYDVR0RBCYwJIIMZml4dHVyZS50ZXN0gg4qLmZpeHR1cmUudGVzdIcEfwAAATAdBgNVHQ4EFgQUg3mDdLyADW9Jq+XSHy0zRykSsAswHwYDVR0jBBgwFoAUf39X5wLME9MOriHgN3l21CvgYjkwCgYIKoZIzj0EAwIDRwAwRAIgT0N7qAPpnftdfwbZynKYoyhH70dR/vXPwRePp4hZA/QCIAmzLtE2bJE06a58LPPP7xK/Bu2jevpbRMa4dAetygMW'
const ROOT_CERTIFICATE = 'MIIBwTCCAWegAwIBAgIUJhfMBplMCfHctmYtWlUu+26mdoYwCgYIKoZIzj0EAwIwLTEUMBIGA1UECgwLT3Jpdm9uIFRlc3QxFTATBgNVBAMMDEZpeHR1cmUgUm9vdDAgFw0yNjEyMjAyMDUwNTBaGA8yMTI2MTEyNjIwNTA1MFowLTEUMBIGA1UECgwLT3Jpdm9uIFRlc3QxFTATBgNVBAMMDEZpeHR1cmUgUm9vdDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABGtSvt5ekGyjMl9IohVi0BPD1Jf/T+A5ksFq+QOqtICVU5U6w94l34LZ1aJfDLcr2IMz9/TP8iipYlgbGVXZgS2jYzBhMB0GA1UdDgQWBBR/f1fnAswT0w6uIeA3eXbUK+BiOTAfBgNVHSMEGDAWgBR/f1fnAswT0w6uIeA3eXbUK+BiOTAPBgNVHRMBAf8EBTADAQH/MA4GA1UdDwEB/wQEAwIBBjAKBggqhkjOPQQDAgNIADBFAiAtZyBD/cjkpFSaNhKKhzeUaVqU0vlYRwCaGVOM7IEUIwIhAMyDCquY05m8DNjmMpVY2eGYWwqkIFxoGqK896mSvTJ4'
/** What Node signed `MESSAGE` with the P-256 key as, in DER and in IEEE P1363 form (ECDSA signatures differ from run to run). */
const NODE_ECDSA_DER = 'MEUCIGa9zRqTYrCswfdaLeMBdp3g/kJ0SR9xQxWt9e9z2C7SAiEAtBsvKML+5EBA0zw35iGo6FZP+rt2TFuwzhU/XvsuC00='
const NODE_ECDSA_P1363 = 'k/AoZI0/BXxOnJCBg8hVWZvbGl78S8ds3VezgQp1yDEvAs3ByMTDxiOvjOPUeLAF0xQyfNFk/OZDKiztrjoOXQ=='
const MESSAGE = Buffer.from('orivon signs this message')
const TAMPERED_MESSAGE = Buffer.from('orivon signs this messagE')

/** A PEM block of `label` around a base64 body, 64 columns to a line, as Node and OpenSSL write one. */
const pem = (label: string, base64: string): string => `-----BEGIN ${label}-----\n${base64.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END ${label}-----\n`
const pemBody = (text: string | Buffer): string => String(text).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
const pemLabel = (text: string | Buffer): string => /^-----BEGIN (.+)-----$/m.exec(String(text))?.[1] ?? 'no PEM block'

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** What `call` threw, or that it did not. */
function thrown (call: () => unknown): Thrown | 'did not throw' {
  try { call() } catch (error) {
    const { name, code, message } = error as Error & { code?: string }
    return { name, code, message }
  }
  return 'did not throw'
}

/** Its `asymmetricKeyDetails`, with the bigint an RSA key holds as text so the answer crosses to the test as JSON. */
function detailsOf (key: crypto.KeyObject): Record<string, unknown> {
  return Object.fromEntries(Object.entries(key.asymmetricKeyDetails ?? {}).map(([name, value]) => [name, typeof value === 'bigint' ? String(value) : value]))
}

function describeKeys (pair: { publicKey: crypto.KeyObject, privateKey: crypto.KeyObject }, another: crypto.KeyObject, digest: string | null): KeyFacts {
  const { publicKey, privateKey } = pair
  const signature = crypto.sign(digest, MESSAGE, privateKey)
  return {
    publicIsKeyObject: publicKey instanceof crypto.KeyObject,
    privateIsKeyObject: privateKey instanceof crypto.KeyObject,
    publicType: publicKey.type,
    privateType: privateKey.type,
    asymmetricKeyType: publicKey.asymmetricKeyType,
    details: detailsOf(publicKey),
    publicPemLabel: pemLabel(publicKey.export({ type: 'spki', format: 'pem' })),
    privatePemLabel: pemLabel(privateKey.export({ type: 'pkcs8', format: 'pem' })),
    publicFromPrivateEquals: publicKey.equals(crypto.createPublicKey(privateKey)),
    equalsItself: privateKey.equals(privateKey),
    publicEqualsPrivate: publicKey.equals(privateKey),
    equalsAnotherPair: publicKey.equals(another),
    signature: {
      length: signature.length,
      verifies: crypto.verify(digest, MESSAGE, publicKey, signature),
      tamperedMessageVerifies: crypto.verify(digest, TAMPERED_MESSAGE, publicKey, signature)
    }
  }
}

/** `generateKeyPair` in its callback form, which RSA takes without holding the page while it searches for primes. */
async function pairByCallback (modulusLength: number): Promise<{ publicKey: crypto.KeyObject, privateKey: crypto.KeyObject }> {
  return await new Promise((resolve, reject) => {
    crypto.generateKeyPair('rsa', { modulusLength }, (error, publicKey, privateKey) => {
      if (error !== null) reject(error)
      else resolve({ publicKey, privateKey })
    })
  })
}

async function generated (): Promise<NonNullable<CryptoKeysResults['generated']>> {
  return {
    ed25519: await attempt(() => describeKeys(crypto.generateKeyPairSync('ed25519'), crypto.generateKeyPairSync('ed25519').publicKey, null)),
    ec: await attempt(() => describeKeys(
      crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey, 'sha256')),
    rsa: await attempt(async () => describeKeys(await pairByCallback(2048), (await pairByCallback(2048)).publicKey, 'sha256'))
  }
}

async function encoded (): Promise<NonNullable<CryptoKeysResults['encoded']>> {
  const pemPair = await new Promise<{ publicKey: unknown, privateKey: unknown }>((resolve, reject) => {
    crypto.generateKeyPair('ec', {
      namedCurve: 'P-256',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    }, (error, publicKey, privateKey) => { if (error !== null) reject(error); else resolve({ publicKey, privateKey }) })
  })
  const derPair = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' }
  })
  return {
    pem: {
      publicType: typeof pemPair.publicKey,
      publicLabel: pemLabel(pemPair.publicKey as string),
      privateType: typeof pemPair.privateKey,
      privateLabel: pemLabel(pemPair.privateKey as string)
    },
    der: { publicIsBuffer: Buffer.isBuffer(derPair.publicKey), publicLength: derPair.publicKey.length, privateLength: derPair.privateKey.length }
  }
}

function imported (): NonNullable<CryptoKeysResults['imported']> {
  const edPem = pem('PRIVATE KEY', ED25519_PKCS8)
  const ecPem = pem('PRIVATE KEY', EC_PKCS8)
  const edPrivate = crypto.createPrivateKey(edPem)
  const ecPrivate = crypto.createPrivateKey(ecPem)
  const ecPublic = crypto.createPublicKey(ecPrivate)
  const secret = crypto.createSecretKey(Buffer.from('00112233445566778899aabbccddeeff', 'hex'))
  return {
    ed25519: {
      privateType: edPrivate.type,
      privateKeyType: edPrivate.asymmetricKeyType,
      publicFromPrivateEquals: crypto.createPublicKey(edPem).equals(crypto.createPublicKey(edPrivate)),
      publicPemEqualsPublic: crypto.createPublicKey(pem('PUBLIC KEY', ED25519_SPKI)).equals(crypto.createPublicKey(edPrivate)),
      spkiDerHex: crypto.createPublicKey(edPrivate).export({ type: 'spki', format: 'der' }).toString('hex'),
      publicJwk: crypto.createPublicKey(edPrivate).export({ format: 'jwk' })
    },
    ec: {
      privateType: ecPrivate.type,
      asymmetricKeyType: ecPrivate.asymmetricKeyType,
      details: ecPrivate.asymmetricKeyDetails,
      pkcs8PemIsTheInput: ecPrivate.export({ type: 'pkcs8', format: 'pem' }) === ecPem,
      sec1Body: pemBody(ecPrivate.export({ type: 'sec1', format: 'pem' })),
      publicJwk: ecPublic.export({ format: 'jwk' }),
      privateJwkHasD: typeof ecPrivate.export({ format: 'jwk' }).d === 'string',
      publicSpkiBody: pemBody(ecPublic.export({ type: 'spki', format: 'pem' })),
      publicEqualsPublicFromPrivate: ecPublic.equals(crypto.createPublicKey(ecPem))
    },
    secret: {
      type: secret.type,
      asymmetricKeyType: secret.asymmetricKeyType,
      symmetricKeySize: secret.symmetricKeySize,
      exportedHex: secret.export().toString('hex'),
      jwk: secret.export({ format: 'jwk' }),
      equalsSameBytes: secret.equals(crypto.createSecretKey(Buffer.from('00112233445566778899aabbccddeeff', 'hex'))),
      equalsOtherBytes: secret.equals(crypto.createSecretKey(Buffer.from('00112233445566778899aabbccddeef0', 'hex')))
    }
  }
}

function keyErrors (): NonNullable<CryptoKeysResults['keyErrors']> {
  const edPublic = crypto.createPublicKey(pem('PUBLIC KEY', ED25519_SPKI))
  const secret = crypto.createSecretKey(Buffer.alloc(16, 1))
  return {
    privateKeyFromText: thrown(() => crypto.createPrivateKey('not a key')),
    privateExportOfAPublicKey: thrown(() => edPublic.export({ type: 'pkcs8', format: 'pem' })),
    pemExportOfASecretKey: thrown(() => secret.export({ type: 'spki', format: 'pem' } as unknown as crypto.KeyExportOptions<'pem'>))
  }
}

function oneShot (): NonNullable<CryptoKeysResults['oneShot']> {
  const edPrivate = crypto.createPrivateKey(pem('PRIVATE KEY', ED25519_PKCS8))
  const edPublic = crypto.createPublicKey(edPrivate)
  const edSignature = crypto.sign(null, MESSAGE, edPrivate)
  const flipped = Buffer.from(edSignature)
  flipped[0] = (flipped[0] ?? 0) ^ 1

  const ecPrivate = crypto.createPrivateKey(pem('PRIVATE KEY', EC_PKCS8))
  const ecPublic = crypto.createPublicKey(ecPrivate)
  const ecSignature = crypto.sign('sha256', MESSAGE, ecPrivate)
  const p1363 = crypto.sign('sha256', MESSAGE, { key: ecPrivate, dsaEncoding: 'ieee-p1363' })
  return {
    ed25519: {
      signatureHex: edSignature.toString('hex'),
      verifies: crypto.verify(null, MESSAGE, edPublic, edSignature),
      tamperedMessageVerifies: crypto.verify(null, TAMPERED_MESSAGE, edPublic, edSignature),
      tamperedSignatureVerifies: crypto.verify(null, MESSAGE, edPublic, flipped)
    },
    ecdsa: {
      derFirstByte: ecSignature[0] ?? -1,
      derLengthInRange: ecSignature.length >= 64 && ecSignature.length <= 72,
      verifies: crypto.verify('sha256', MESSAGE, ecPublic, ecSignature),
      tamperedMessageVerifies: crypto.verify('sha256', TAMPERED_MESSAGE, ecPublic, ecSignature),
      otherDigestVerifies: crypto.verify('sha384', MESSAGE, ecPublic, ecSignature),
      nodeMadeSignatureVerifies: crypto.verify('sha256', MESSAGE, ecPublic, Buffer.from(NODE_ECDSA_DER, 'base64')),
      p1363Length: p1363.length,
      p1363Verifies: crypto.verify('sha256', MESSAGE, { key: ecPublic, dsaEncoding: 'ieee-p1363' }, p1363),
      nodeMadeP1363Verifies: crypto.verify('sha256', MESSAGE, { key: ecPublic, dsaEncoding: 'ieee-p1363' }, Buffer.from(NODE_ECDSA_P1363, 'base64'))
    }
  }
}

function streaming (): NonNullable<CryptoKeysResults['streaming']> {
  const ecPrivate = crypto.createPrivateKey(pem('PRIVATE KEY', EC_PKCS8))
  const ecPublic = crypto.createPublicKey(ecPrivate)
  const edPrivate = crypto.createPrivateKey(pem('PRIVATE KEY', ED25519_PKCS8))
  const signature = crypto.createSign('sha256').update('orivon signs ').update('this message').sign(ecPrivate)
  const verifier = (message: Buffer): crypto.Verify => crypto.createVerify('sha256').update(message)
  return {
    ecdsa: {
      signatureIsBuffer: Buffer.isBuffer(signature),
      verifies: verifier(MESSAGE).verify(ecPublic, signature),
      tamperedMessageVerifies: verifier(TAMPERED_MESSAGE).verify(ecPublic, signature),
      nodeMadeSignatureVerifies: verifier(MESSAGE).verify(ecPublic, Buffer.from(NODE_ECDSA_DER, 'base64')),
      base64Verifies: verifier(MESSAGE).verify(ecPublic, crypto.createSign('sha256').update(MESSAGE).sign(ecPrivate, 'base64'), 'base64')
    },
    // `createSign` has no digest-less form: an Ed25519 key signs through `crypto.sign(null, ...)`, and refuses a digest.
    ed25519WithADigestThrows: thrown(() => crypto.createSign('sha256').update(MESSAGE).sign(edPrivate)) !== 'did not throw'
  }
}

function describeCertificate (certificate: crypto.X509Certificate, pemText: string): CertificateFacts {
  const publicKey = certificate.publicKey
  return {
    subject: certificate.subject,
    issuer: certificate.issuer,
    validFrom: certificate.validFrom,
    validTo: certificate.validTo,
    fingerprint256: certificate.fingerprint256,
    serialNumber: certificate.serialNumber,
    subjectAltName: certificate.subjectAltName,
    ca: certificate.ca,
    publicKey: {
      isKeyObject: publicKey instanceof crypto.KeyObject,
      type: publicKey.type,
      asymmetricKeyType: publicKey.asymmetricKeyType,
      namedCurve: publicKey.asymmetricKeyDetails?.namedCurve
    },
    rawLength: certificate.raw.length,
    printsAsItsPem: certificate.toString() === pemText,
    fingerprintAfterDerRoundTrip: new crypto.X509Certificate(certificate.raw).fingerprint256
  }
}

function certificates (): NonNullable<CryptoKeysResults['certificates']> {
  const leafPem = pem('CERTIFICATE', LEAF_CERTIFICATE)
  const rootPem = pem('CERTIFICATE', ROOT_CERTIFICATE)
  const leaf = new crypto.X509Certificate(leafPem)
  const root = new crypto.X509Certificate(rootPem)
  const leafKey = crypto.createPrivateKey(pem('PRIVATE KEY', EC_PKCS8))
  const otherKey = crypto.createPrivateKey(pem('PRIVATE KEY', ED25519_PKCS8))
  return {
    leaf: describeCertificate(leaf, leafPem),
    root: describeCertificate(root, rootPem),
    checkHost: Object.fromEntries(['fixture.test', 'www.fixture.test', 'a.b.fixture.test', 'other.test'].map((name) => [name, leaf.checkHost(name)])),
    checkIP: { '127.0.0.1': leaf.checkIP('127.0.0.1'), '127.0.0.2': leaf.checkIP('127.0.0.2') },
    verify: {
      'leaf by root': leaf.verify(root.publicKey),
      'leaf by itself': leaf.verify(leaf.publicKey),
      'root by itself': root.verify(root.publicKey),
      'root by leaf': root.verify(leaf.publicKey),
      'leaf by an Ed25519 key': leaf.verify(crypto.createPublicKey(otherKey))
    },
    checkIssued: {
      'leaf by root': leaf.checkIssued(root),
      'root by leaf': root.checkIssued(leaf),
      'root by itself': root.checkIssued(root),
      'leaf by itself': leaf.checkIssued(leaf)
    },
    checkPrivateKey: { 'its own': leaf.checkPrivateKey(leafKey), 'an Ed25519 key': leaf.checkPrivateKey(otherKey) },
    publicKeyEqualsPublicKeyOfItsPrivateKey: leaf.publicKey.equals(crypto.createPublicKey(leafKey)),
    notACertificate: thrown(() => new crypto.X509Certificate('not a certificate'))
  }
}

function derivations (): NonNullable<CryptoKeysResults['derivations']> {
  const hkdf = crypto.hkdfSync('sha256', Buffer.from('input keying material'), Buffer.from('orivon-salt'), Buffer.from('orivon info'), 42)
  return {
    scrypt: crypto.scryptSync('correct horse battery staple', 'orivon-salt', 32).toString('hex'),
    pbkdf2: crypto.pbkdf2Sync('correct horse battery staple', 'orivon-salt', 10_000, 32, 'sha256').toString('hex'),
    hkdf: { constructorName: hkdf.constructor.name, byteLength: hkdf.byteLength, hex: Buffer.from(hkdf).toString('hex') },
    hkdfOfStrings: Buffer.from(crypto.hkdfSync('sha512', 'ikm', 'salt', 'info', 16)).toString('hex')
  }
}

function helpers (): NonNullable<CryptoKeysResults['helpers']> {
  const bytes = Buffer.from('0102030405', 'hex')
  return {
    timingSafeEqual: {
      equal: crypto.timingSafeEqual(bytes, Buffer.from('0102030405', 'hex')),
      different: crypto.timingSafeEqual(bytes, Buffer.from('0102030406', 'hex')),
      lengthError: thrown(() => crypto.timingSafeEqual(bytes, Buffer.alloc(4))),
      stringError: thrown(() => crypto.timingSafeEqual('a' as unknown as Buffer, 'b' as unknown as Buffer))
    },
    checkPrime: {
      'the Mersenne prime 2^127 - 1': crypto.checkPrimeSync(2n ** 127n - 1n),
      'that number plus 2': crypto.checkPrimeSync(2n ** 127n + 1n),
      '2^127 - 1 as bytes': crypto.checkPrimeSync(Buffer.from('7fffffffffffffffffffffffffffffff', 'hex')),
      '2^521 - 1 with 8 rounds': crypto.checkPrimeSync(2n ** 521n - 1n, { checks: 8 }),
      '561, a Carmichael number': crypto.checkPrimeSync(561n),
      1: crypto.checkPrimeSync(1n),
      'a number, not a bigint': thrown(() => crypto.checkPrimeSync(7 as unknown as bigint))
    },
    hash: {
      hex: crypto.hash('sha256', 'abc'),
      base64: crypto.hash('sha256', Buffer.from('abc'), 'base64'),
      bufferHex: (crypto.hash('sha1', 'abc', 'buffer')).toString('hex'),
      md5OfNothing: crypto.hash('md5', ''),
      numberError: thrown(() => crypto.hash('sha256', 5 as unknown as string))
    }
  }
}

async function run (): Promise<CryptoKeysResults> {
  return {
    generated: await generated(),
    encoded: await attempt(encoded),
    imported: await attempt(imported),
    keyErrors: await attempt(keyErrors),
    oneShot: await attempt(oneShot),
    streaming: await attempt(streaming),
    certificates: await attempt(certificates),
    derivations: await attempt(derivations),
    helpers: await attempt(helpers)
  }
}

;(globalThis as unknown as { nodeCryptoE2e: { run: () => Promise<CryptoKeysResults> } }).nodeCryptoE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
