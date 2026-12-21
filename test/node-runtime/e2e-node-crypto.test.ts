// What a Node program counts on from `crypto` in a bundled app page: key pairs of Ed25519, P-256 and RSA 2048 that are `KeyObject`s
// with `type`, `asymmetricKeyType`, PEM `export` and `equals`; keys read from the PEM Node wrote and written back byte for byte;
// `sign`, `verify`, `createSign` and `createVerify` that accept what they made and what Node made and refuse a changed message;
// `X509Certificate` over a PEM certificate; `scryptSync`, `pbkdf2Sync` and `hkdfSync` that return Node's bytes; and `timingSafeEqual`,
// `checkPrimeSync` and `crypto.hash`. One launch runs every case; each expected value is what Node 24 answers.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-crypto.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { CryptoKeysResults } from './crypto-keys-sign-x509-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://node-crypto-e2e.orivon.test'
const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.node-crypto-e2e',
  name: 'node crypto e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['app.js'],
  capabilities: {}
}

let app: ElectronApplication | undefined
let results: CryptoKeysResults
let detail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const html = '<!doctype html><html><head><title>node crypto fixture</title><script src="/app.js"></script></head><body><h1>node crypto fixture</h1></body></html>'
  const served = await serveApp(app, ORIGIN, MANIFEST, null, {
    '/index.html': new TextEncoder().encode(html),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./crypto-keys-sign-x509-entry.ts', import.meta.url)))
  })
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, 'node crypto fixture')
  await waitForPageGlobal(view, 'nodeCryptoE2e')
  results = await evaluateRetrying(view, async () => await (globalThis as unknown as { nodeCryptoE2e: { run: () => Promise<CryptoKeysResults> } }).nodeCryptoE2e.run(), 90_000)
  detail = JSON.stringify(results)
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What a key pair made for `asymmetricKeyType` reports: two `KeyObject`s of the kinds `public` and `private`, PEM blocks, and `equals`. */
const keyPair = (asymmetricKeyType: string, details: Record<string, unknown>): Record<string, unknown> => ({
  publicIsKeyObject: true,
  privateIsKeyObject: true,
  publicType: 'public',
  privateType: 'private',
  asymmetricKeyType,
  details,
  publicPemLabel: 'PUBLIC KEY',
  privatePemLabel: 'PRIVATE KEY',
  publicFromPrivateEquals: true,
  equalsItself: true,
  publicEqualsPrivate: false,
  equalsAnotherPair: false
})

/** The part of a generated pair's report that the signature of a made key decides: whether it verifies, and not once the message changes. */
const verifies = { verifies: true, tamperedMessageVerifies: false }

it('[app:node-crypto-keys-signatures-and-certificates] crypto makes Ed25519, P-256 and RSA 2048 key pairs of KeyObjects, reads and writes keys as PEM, signs and verifies (what Node signed too) and refuses a changed message, reads X.509 certificates, and derives the keys Node does', () => {
  expect(results.error, detail).toBeUndefined()

  // generateKeyPairSync and generateKeyPair make KeyObjects, with the encodings the options ask for in their place.
  const generated = results.generated as unknown as Record<string, { signature: { length: number } } & Record<string, unknown>>
  for (const [type, { signature, ...facts }] of Object.entries(generated)) {
    expect(facts, `a ${type} pair: ${detail}`).toEqual(keyPair(
      type,
      { ed25519: {}, ec: { namedCurve: 'prime256v1' }, rsa: { modulusLength: 2048, publicExponent: '65537' } }[type] as Record<string, unknown>
    ))
    expect(signature, `a ${type} signature: ${detail}`).toMatchObject(verifies)
  }
  expect(generated.ed25519?.signature.length).toBe(64)
  expect(generated.rsa?.signature.length).toBe(256)
  // An ECDSA signature is DER of two integers: 70 to 72 bytes for P-256, shorter when a leading byte is zero.
  expect(generated.ec?.signature.length, detail).toBeGreaterThanOrEqual(64)
  expect(generated.ec?.signature.length, detail).toBeLessThanOrEqual(72)
  expect(results.encoded, detail).toEqual({
    pem: { publicType: 'string', publicLabel: 'PUBLIC KEY', privateType: 'string', privateLabel: 'PRIVATE KEY' },
    der: { publicIsBuffer: true, publicLength: 44, privateLength: 48 }
  })

  // createPrivateKey, createPublicKey and createSecretKey read what Node wrote and write it back as Node does.
  expect(results.imported, detail).toEqual({
    ed25519: {
      privateType: 'private',
      privateKeyType: 'ed25519',
      publicFromPrivateEquals: true,
      publicPemEqualsPublic: true,
      spkiDerHex: '302a300506032b6570032100e9091ac89fff87e39b2289f0b000db37ebef7256467a184aa8a59b8043a39bed',
      publicJwk: { crv: 'Ed25519', x: '6QkayJ__h-ObIonwsADbN-vvclZGehhKqKWbgEOjm-0', kty: 'OKP' }
    },
    ec: {
      privateType: 'private',
      asymmetricKeyType: 'ec',
      details: { namedCurve: 'prime256v1' },
      pkcs8PemIsTheInput: true,
      sec1Body: 'MHcCAQEEIPF7CJNzLjHUWmvhDDI/+lugyZm3Y4QhF8pxoWpQGpV6oAoGCCqGSM49AwEHoUQDQgAErVekJ7gYe70B2H4UBAFCdwKC567zauMdsgQBnr6Y32YS4nqvX75VzDBlXmU+mEHJMFnpR4vJrSQOKgB/rs7D/w==',
      publicJwk: { kty: 'EC', x: 'rVekJ7gYe70B2H4UBAFCdwKC567zauMdsgQBnr6Y32Y', y: 'EuJ6r1--VcwwZV5lPphByTBZ6UeLya0kDioAf67Ow_8', crv: 'P-256' },
      privateJwkHasD: true,
      publicSpkiBody: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAErVekJ7gYe70B2H4UBAFCdwKC567zauMdsgQBnr6Y32YS4nqvX75VzDBlXmU+mEHJMFnpR4vJrSQOKgB/rs7D/w==',
      publicEqualsPublicFromPrivate: true
    },
    secret: {
      type: 'secret',
      symmetricKeySize: 16,
      exportedHex: '00112233445566778899aabbccddeeff',
      jwk: { kty: 'oct', k: 'ABEiM0RVZneImaq7zN3u_w' },
      equalsSameBytes: true,
      equalsOtherBytes: false
    }
  })
  expect(results.keyErrors, detail).toEqual({
    privateKeyFromText: { name: 'Error', code: 'ERR_OSSL_UNSUPPORTED', message: 'error:1E08010C:DECODER routines::unsupported' },
    privateExportOfAPublicKey: { name: 'TypeError', code: 'ERR_INVALID_ARG_VALUE', message: "The property 'options.type' is invalid. Received 'pkcs8'" },
    pemExportOfASecretKey: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_VALUE',
      message: "The property 'options.format' must be one of: undefined, 'buffer', 'jwk'. Received 'pem'"
    }
  })

  // sign, verify, createSign and createVerify: Ed25519 gives Node's bytes, ECDSA gives its own and verifies Node's.
  expect(results.oneShot, detail).toEqual({
    ed25519: {
      signatureHex: '0f9e4bc4b8502e48a71ae8ed420925875e551595cad2883e76da09076ff0255d570a558d315a1d99a3beaaa0c87b567ad3d1b2eb5246fbe4f119685fde7a3706',
      verifies: true,
      tamperedMessageVerifies: false,
      tamperedSignatureVerifies: false
    },
    ecdsa: {
      derFirstByte: 0x30,
      derLengthInRange: true,
      verifies: true,
      tamperedMessageVerifies: false,
      otherDigestVerifies: false,
      nodeMadeSignatureVerifies: true,
      p1363Length: 64,
      p1363Verifies: true,
      nodeMadeP1363Verifies: true
    }
  })
  expect(results.streaming, detail).toEqual({
    ecdsa: { signatureIsBuffer: true, verifies: true, tamperedMessageVerifies: false, nodeMadeSignatureVerifies: true, base64Verifies: true },
    ed25519WithADigestThrows: true
  })

  // X509Certificate over a PEM certificate and the root that issued it.
  const root = {
    subject: 'O=Orivon Test\nCN=Fixture Root',
    issuer: 'O=Orivon Test\nCN=Fixture Root',
    validFrom: 'Dec 20 20:50:50 2026 GMT',
    validTo: 'Nov 26 20:50:50 2126 GMT',
    fingerprint256: '1B:9D:EA:3A:BA:22:14:09:68:45:10:F4:5E:B5:44:2C:73:7B:8B:19:FC:A3:79:A1:D5:80:3B:C0:67:C2:88:83',
    serialNumber: '2617CC06994C09F1DCB6662D5A552EFB6EA67686',
    ca: true,
    publicKey: { isKeyObject: true, type: 'public', asymmetricKeyType: 'ec', namedCurve: 'prime256v1' },
    rawLength: 453,
    printsAsItsPem: true,
    fingerprintAfterDerRoundTrip: '1B:9D:EA:3A:BA:22:14:09:68:45:10:F4:5E:B5:44:2C:73:7B:8B:19:FC:A3:79:A1:D5:80:3B:C0:67:C2:88:83'
  }
  const leaf = {
    subject: 'O=Orivon Test\nCN=fixture.test',
    issuer: 'O=Orivon Test\nCN=Fixture Root',
    validFrom: 'Dec 20 20:50:50 2026 GMT',
    validTo: 'Nov 26 20:50:50 2126 GMT',
    fingerprint256: '99:F8:98:B1:50:E6:5E:8C:31:48:59:C8:93:3B:0D:86:12:BF:F1:6F:17:B7:7E:03:44:4B:B4:90:F2:29:54:5A',
    serialNumber: '60897B2665097A89C7E9B86B0D89EEA4D19FDFAE',
    subjectAltName: 'DNS:fixture.test, DNS:*.fixture.test, IP Address:127.0.0.1',
    ca: false,
    publicKey: { isKeyObject: true, type: 'public', asymmetricKeyType: 'ec', namedCurve: 'prime256v1' },
    rawLength: 492,
    printsAsItsPem: true,
    fingerprintAfterDerRoundTrip: '99:F8:98:B1:50:E6:5E:8C:31:48:59:C8:93:3B:0D:86:12:BF:F1:6F:17:B7:7E:03:44:4B:B4:90:F2:29:54:5A'
  }
  expect(results.certificates, detail).toEqual({
    leaf,
    root,
    checkHost: { 'fixture.test': 'fixture.test', 'www.fixture.test': '*.fixture.test', 'a.b.fixture.test': undefined, 'other.test': undefined },
    checkIP: { '127.0.0.1': '127.0.0.1', '127.0.0.2': undefined },
    verify: { 'leaf by root': true, 'leaf by itself': false, 'root by itself': true, 'root by leaf': false, 'leaf by an Ed25519 key': false },
    checkIssued: { 'leaf by root': true, 'root by leaf': false, 'root by itself': true, 'leaf by itself': false },
    checkPrivateKey: { 'its own': true, 'an Ed25519 key': false },
    publicKeyEqualsPublicKeyOfItsPrivateKey: true,
    notACertificate: { name: 'Error', code: 'ERR_OSSL_PEM_NO_START_LINE', message: 'error:0480006C:PEM routines::no start line' }
  })

  // Key derivation: the bytes are Node's.
  expect(results.derivations, detail).toEqual({
    scrypt: 'ca407a9634372832a601941cade8be46885a8cee57f99a71fed619929e7f5b80',
    pbkdf2: '421ed02843cc6bf54a0f28121821754ec0fc04c7fc8e90c5607aff4f96b930f1',
    hkdf: { constructorName: 'ArrayBuffer', byteLength: 42, hex: 'dd35883e430b4fa49a06e10548bd4fe8d506a01469487a23c5ca4499f3c76fd920cc729d49f90b8af810' },
    hkdfOfStrings: 'f8666bd3fdd88840c947614272dd065c'
  })

  // timingSafeEqual, checkPrimeSync and crypto.hash answer, and refuse a bad argument, as Node does.
  expect(results.helpers, detail).toEqual({
    timingSafeEqual: {
      equal: true,
      different: false,
      lengthError: { name: 'RangeError', code: 'ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH', message: 'Input buffers must have the same byte length' },
      stringError: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "buf1" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.'
      }
    },
    checkPrime: {
      'the Mersenne prime 2^127 - 1': true,
      'that number plus 2': false,
      '2^127 - 1 as bytes': true,
      '2^521 - 1 with 8 rounds': true,
      '561, a Carmichael number': false,
      1: false,
      'a number, not a bigint': {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "candidate" argument must be of type bigint or an instance of ArrayBuffer, TypedArray, Buffer, or DataView. Received type number (7)'
      }
    },
    hash: {
      hex: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      base64: 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=',
      bufferHex: 'a9993e364706816aba3e25717850c26c9cd0d89d',
      md5OfNothing: 'd41d8cd98f00b204e9800998ecf8427e',
      numberError: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "input" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5)'
      }
    }
  })
})
