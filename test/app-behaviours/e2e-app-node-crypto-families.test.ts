// A bundled Node program's `crypto` in an installed site's page, in a web Worker of it and in a `worker_threads`
// thread, under the policy the site is served with: every family of key signs, verifies, derives and agrees, and Node
// itself reads each answer. DSA keys are the one family `crypto` here does not have, and it says so by name.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-crypto-families.test.ts
import * as nodeCrypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import type { Input, Results } from './node-crypto-families-run.js'

const ORIGIN = 'https://node-crypto-families-e2e.orivon.test'
const TITLE = 'node crypto families'
const MESSAGE = 'what both sides signed and derived from'

let app: ElectronApplication | undefined
let view: Page

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  const script = await bundleForApp(fileURLToPath(new URL('./node-crypto-families-entry.ts', import.meta.url)))
  const worker = await bundleForApp(fileURLToPath(new URL('./node-crypto-families-web-worker.ts', import.meta.url)))
  const thread = await bundleForApp(fileURLToPath(new URL('./node-crypto-families-thread.ts', import.meta.url)))
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.node-crypto-families-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['app.js', 'worker.js', 'thread.js'], capabilities: {} }
  const page = new TextEncoder().encode(`<!doctype html><title>${TITLE}</title><body><script src="/app.js"></script></body>`)
  expect(await serveApp(app, ORIGIN, manifest, null, { '/index.html': page, '/app.js': script, '/worker.js': worker, '/thread.js': thread })).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'probe')
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const AGREEMENTS: Array<[string, () => nodeCrypto.KeyPairKeyObjectResult]> = [
  ['prime256v1', () => nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })],
  ['secp384r1', () => nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' })],
  ['secp521r1', () => nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'secp521r1' })],
  ['secp256k1', () => nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'secp256k1' })],
  ['x25519', () => nodeCrypto.generateKeyPairSync('x25519')],
  ['x448', () => nodeCrypto.generateKeyPairSync('x448')]
]
const pem = (key: nodeCrypto.KeyObject): string => key.export({ type: 'spki', format: 'pem' }) as string
const node = nodeCrypto as unknown as {
  argon2Sync: (algorithm: string, options: object) => Buffer
  decapsulate: (key: nodeCrypto.KeyObject, ciphertext: Buffer) => Buffer
}

async function proves (where: 'page' | 'worker' | 'thread'): Promise<void> {
  const peers = AGREEMENTS.map(([name, make]) => ({ name, pair: make() }))
  const dhOwn = nodeCrypto.getDiffieHellman('modp14')
  dhOwn.generateKeys()
  const kemPair = nodeCrypto.generateKeyPairSync('ml-kem-768' as 'x25519')
  const input: Input = { message: MESSAGE, peers: Object.fromEntries(peers.map(({ name, pair }) => [name, pem(pair.publicKey)])), dhPeer: dhOwn.getPublicKey('hex'), kemPeer: pem(kemPair.publicKey), dsaKey: nodeCrypto.generateKeyPairSync('dsa', { modulusLength: 2048, divisorLength: 256 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string }
  const results = await view.evaluate(async ([call, value]) => await (window as unknown as { probe: Record<string, (i: unknown) => unknown> }).probe[call as string]!(value), [where, input] as const) as Results

  const digests: Record<string, string | null> = { rsa: 'sha256', 'rsa-pss': 'sha256', prime256v1: 'sha256', secp384r1: 'sha384', secp521r1: 'sha512', secp256k1: 'sha256', ed25519: null, ed448: null, dsa: 'sha256', 'ml-dsa-65': null, 'slh-dsa-sha2-128f': null }
  const signed = Object.fromEntries(Object.entries(results.signatures).map(([name, made]) => [name, 'error' in made
    ? made.error
    : { verifies: made.verifies, changedVerifies: made.changedVerifies, node: nodeCrypto.verify(digests[name], Buffer.from(MESSAGE), made.publicPem, Buffer.from(made.signature, 'hex')) }]))
  const good = Object.fromEntries(Object.keys(digests).map((name) => [name, { verifies: true, changedVerifies: false, node: true }]))
  expect(signed).toEqual({ ...good, dsa: expect.stringContaining('dsa keys, which this build does not have') })

  expect(results.derived).toEqual({
    pbkdf2: nodeCrypto.pbkdf2Sync(MESSAGE, 'salt', 1000, 32, 'sha256').toString('hex'),
    hkdf: Buffer.from(nodeCrypto.hkdfSync('sha384', MESSAGE, 'salt', 'info', 32)).toString('hex'),
    scrypt: nodeCrypto.scryptSync(MESSAGE, 'salt', 32).toString('hex'),
    argon2id: node.argon2Sync('argon2id', { message: MESSAGE, nonce: '0123456789abcdef', parallelism: 1, tagLength: 32, memory: 64, passes: 2 }).toString('hex'),
    hmac: nodeCrypto.createHmac('sha512', 'salt').update(MESSAGE).digest('hex')
  })

  const agreed = Object.fromEntries(peers.map(({ name, pair }) => {
    const made = results.agreed[name]!
    return [name, 'error' in made ? made.error : nodeCrypto.diffieHellman({ privateKey: pair.privateKey, publicKey: nodeCrypto.createPublicKey(made.publicPem) }).toString('hex') === made.secret]
  }))
  expect(agreed).toEqual(Object.fromEntries(peers.map(({ name }) => [name, true])))
  const { dh, kem } = results
  expect('error' in kem ? kem.error : node.decapsulate(kemPair.privateKey, Buffer.from(kem.ciphertext, 'hex')).toString('hex') === kem.secret).toBe(true)
  expect('error' in dh ? dh.error : dhOwn.computeSecret(dh.publicKey, 'hex', 'hex') === dh.secret).toBe(true)
  expect('error' in dh ? dh.error : dh.secretType, 'computeSecret(key, \'hex\', \'hex\') answers a string, as in Node').toBe('string')
}

it('[app:node-crypto-every-family-in-a-page] a page of a site under the default policy signs, verifies, derives and agrees with every family of key', async () => {
  await proves('page')
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:node-crypto-every-family-in-a-worker] a Worker of the site does the same', async () => {
  await proves('worker')
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:node-crypto-every-family-in-a-thread] a worker_threads thread of the site does the same', async () => {
  await proves('thread')
}, QA_TEST_TIMEOUT_MS * 2)
