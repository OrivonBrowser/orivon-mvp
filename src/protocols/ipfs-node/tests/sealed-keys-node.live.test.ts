import { fork } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { generateKeyPair } from '@libp2p/crypto/keys'
import esbuild from 'esbuild'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { create as digestOf } from 'multiformats/hashes/digest'
import { sha256 as multihashSha256 } from 'multiformats/hashes/sha2'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PLAIN_START_FEATURES } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { SESSION_ONLY_STORAGE } from '../../../main/keyring/seed-store.js'
import { createFakeKeyring } from '../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../main/standards/model-providers/credential-vault.js'
import type { CredentialVault } from '../../../main/standards/model-providers/credential-vault.js'
import { IPFS_KEY_ID, IPFS_NODE_KEPT, configureIpfsNodeKey, ipfsNodeSecret } from '../../../main/verifier/ipfs-node-subsystem.js'
import { hasJspi } from '../../../shim/wasi/tests/support/jspi.js'
import { envName } from '../../local-node/protocol.js'
import type { FromNode, LocalNodeConfig, NodeSecret, PinnedFile } from '../../local-node/protocol.js'
import { keepDepsOf } from '../../verifier-host/ipfs-keep.js'
import { ipfsPublish } from '../../verifier-host/ipfs-publish.js'
import type { IpfsPublishOp, IpfsPublished } from '../../verifier-host/keep-protocol.js'
import { createNodeLink } from '../../verifier-host/node-link.js'
import { keyScopeOf, partitionStoreKey } from '../../verifier-host/partition-key.js'
import type { CodeReply, HostConfig } from '../../verifier-host/protocol.js'
import { KEYS_FILE, KEY_SECRET, nodeArguments } from '../config.js'
import { IPFS_NODE } from '../kind.js'
import { IPFS_NODE_IDENTITY, IPFS_NODE_WORDS, featureOptions, routingOptions } from '../protocol.js'
import { keepAnnouncedOptions, relayOptions } from '../relay.js'

// Opt-in, live: what the host sends the IPFS node that seals its keys, against the real build of that node, started to publish and started not to. The sealed build is not in this repository:
// ORIVON_IPFS_SEALED_NODE_DIR names the directory of its transpiled component (`ipfs-node.js` beside the `ipfs-node.core*.wasm` files), and without it,
// or on a Node with no JSPI, the whole run is skipped.
//
//   ORIVON_IPFS_SEALED_NODE_DIR=<build>/dist/ipfs-node.p2 npx vitest run src/protocols/ipfs-node/tests/sealed-keys-node.live.test.ts
//
// Each start is the real utility-process entry (local-node/entry.ts) bundled and forked as a Node process, with the parent port stood in for by the IPC
// channel, and stopped by killing the process, as the controller stops it: the component cannot be stopped inside the test's own process. The node's
// public network is not needed: it bootstraps on its own, and the relay it is given is an address nothing answers. The tests share one data directory
// and one vault, so they run in the order written.

const COMPONENT_DIR = process.env['ORIVON_IPFS_SEALED_NODE_DIR'] ?? ''
const skipReason = COMPONENT_DIR === '' ? 'ORIVON_IPFS_SEALED_NODE_DIR is not set' : !hasJspi ? 'this Node has no JSPI' : undefined

const ENTRY = join(import.meta.dirname, '..', '..', 'local-node', 'entry.ts')
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const OPTIONS = { ...routingOptions(false), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']), ...relayOptions(RELAY), ...keepAnnouncedOptions(true) }
/** The same person before the first yes to publishing: no relay and no port, so the start is given no `--publish`. */
const PLAIN = { ...routingOptions(false), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']), ...keepAnnouncedOptions(true) }
/** The public gateway checker's own test content, which the network holds widely. */
const CONTENT = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
const PARTITION = 'code:app.example'
const PARTITION_SALT = 'ab'.repeat(32)
const KEY_SCOPE_SALT = 'cd'.repeat(32)
const READY_MS = 120_000
const TEST_MS = 240_000

/** The parent port a utility process has, over the IPC channel a plain Node child has; the child ends with its parent, as a utility process does. */
const PARENT_PORT_STUB = `
process.parentPort = {
  postMessage: (data) => { process.send({ kind: 'post', data }) },
  on: (event, listener) => { process.on('message', (message) => { if (message && message.kind === 'to') listener({ data: message.data }) }) }
}
process.on('disconnect', () => process.exit(0))
`

/** A libp2p Ed25519 keypair as a node keeps it unsealed: this protobuf header, then the 32 byte seed and the 32 byte public key. */
const PLAIN_KEYPAIR_HEADER = Buffer.from([0x08, 0x01, 0x12, 0x40])
const KEYPAIR_BYTES = 64

/** Whether `bytes` hold the header of a plain keypair with the 64 bytes of one after it. A sealed value is random bytes: the four of the header meet by chance about once in four billion. */
function holdsPlainKeypair (bytes: Uint8Array): boolean {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = buffer.indexOf(PLAIN_KEYPAIR_HEADER); at !== -1; at = buffer.indexOf(PLAIN_KEYPAIR_HEADER, at + 1)) {
    if (at + PLAIN_KEYPAIR_HEADER.length + KEYPAIR_BYTES <= buffer.length) return true
  }
  return false
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** Every file under `directory`, as its path. */
function filesUnder (directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
}

async function freePort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return port
}

type Reply = CodeReply<{ readonly published: IpfsPublished }>

interface Running {
  readonly endpoint: string
  /** The node's `x-orivon-node-features`, as `GET /health` answered it once the node was up. */
  readonly features: string[]
  /** What the host's own `ipfsPublish` makes of one operation against this node, with the headers it builds. */
  readonly ask: (publish: IpfsPublishOp) => Promise<Reply>
  readonly stop: () => Promise<void>
}

interface Posted { readonly kind: string, readonly data?: FromNode }

const alive = (child: ChildProcess): boolean => child.exitCode === null && child.signalCode === null

describe.skipIf(skipReason !== undefined)(`the IPFS node that seals its keys, against its real build${skipReason === undefined ? '' : ` (skipped: ${skipReason})`}`, () => {
  let scratch = ''
  let dataDir = ''
  let vaultFile = ''
  let bundle = ''
  let stub = ''
  let pins: PinnedFile[] = []
  const started: Running[] = []
  /** Every line any start of the node printed, to show no secret is among them. */
  const output: string[] = []
  const secrets: string[] = []
  let sealedName = ''

  beforeAll(async () => {
    scratch = mkdtempSync(join(tmpdir(), 'orivon-ipfs-sealed-'))
    dataDir = join(scratch, 'ipfs-node')
    vaultFile = join(scratch, 'ipfs-node-key.json')
    mkdirSync(dataDir)
    const built = await esbuild.build({ entryPoints: [ENTRY], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' })
    bundle = join(scratch, 'local-node-host.cjs')
    stub = join(scratch, 'parent-port.cjs')
    writeFileSync(bundle, built.outputFiles[0]?.text ?? '')
    writeFileSync(stub, PARENT_PORT_STUB)
    pins = readdirSync(COMPONENT_DIR, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
      const bytes = readFileSync(join(COMPONENT_DIR, entry.name))
      return { name: entry.name, bytes: bytes.length, sha256: sha256(bytes) }
    })
    expect(pins.map((pin) => pin.name), `${COMPONENT_DIR} holds the component`).toContain('ipfs-node.js')
  }, 60_000)

  afterEach(async () => {
    for (const node of started.splice(0)) await node.stop()
  })

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  const keyring = (file = vaultFile): CredentialVault => createCredentialVault({ path: file, storage: createFakeKeyring() })

  /** The secret the shell would hand this start: from the vault `vault` stands for, through the subsystem's own seal. */
  async function secretFrom (vault: CredentialVault, options: Readonly<Record<string, string>> = OPTIONS): Promise<NodeSecret | undefined> {
    configureIpfsNodeKey({ vault, dataDir: () => dataDir })
    const secret = await ipfsNodeSecret(options)
    if (secret !== undefined) secrets.push(secret.value)
    return secret
  }

  function configFor (apiPort: number, secret: NodeSecret | undefined, options: Readonly<Record<string, string>> = OPTIONS): LocalNodeConfig {
    return { kind: IPFS_NODE.name, apiPort, dataDir, componentDir: COMPONENT_DIR, componentName: 'ipfs-node', files: pins, options, ...(secret === undefined ? {} : { secret }) }
  }

  /** Starts the node as the shell would with `secret` and `options`, and answers once its API answers. */
  async function startNode (secret: NodeSecret | undefined, options: Readonly<Record<string, string>> = OPTIONS): Promise<Running> {
    const apiPort = await freePort()
    const config = configFor(apiPort, secret, options)
    const child = fork(bundle, [], {
      execArgv: ['--experimental-wasm-jspi', '--require', stub],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...process.env, [envName(IPFS_NODE.name, 'LOG')]: '1' }
    })
    const lines: string[] = []
    const take = (chunk: Buffer): void => { for (const line of chunk.toString('utf8').split('\n')) if (line !== '') { lines.push(line); output.push(line) } }
    child.stdout?.on('data', take)
    child.stderr?.on('data', take)
    const exited = new Promise<void>((resolve) => { child.once('exit', () => { resolve() }) })
    const stop = async (): Promise<void> => {
      if (alive(child)) child.kill('SIGKILL')
      await exited
    }
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`the node was not ready in ${String(READY_MS)} ms`)) }, READY_MS)
      child.on('message', (message: Posted) => {
        if (message.data?.type === 'ready') { clearTimeout(timer); resolve() }
        if (message.data?.type === 'failed') { clearTimeout(timer); reject(new Error(`the node failed (${message.data.stage}): ${message.data.message}`)) }
      })
      void exited.then(() => { clearTimeout(timer); reject(new Error('the node ended before it was ready')) })
    })
    try {
      child.send({ kind: 'to', data: { type: 'start', config } })
      await ready
    } catch (error) {
      await stop()
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${lines.slice(-20).join('\n')}`, { cause: error })
    }
    const endpoint = `http://127.0.0.1:${String(apiPort)}`
    const health = await fetch(`${endpoint}/health`)
    await health.body?.cancel()
    const link = createNodeLink(() => {}, IPFS_NODE_IDENTITY, IPFS_NODE_WORDS)
    link.notice({ type: 'node', node: IPFS_NODE_IDENTITY.name, state: 'ready' })
    const hostConfig = { ipfsNode: { endpoint, partitionSalt: PARTITION_SALT, keyScopeSalt: KEY_SCOPE_SALT, lookupService: false } } as HostConfig
    const deps = keepDepsOf(hostConfig, fetch, link, undefined)
    const running: Running = {
      endpoint,
      features: (health.headers.get('x-orivon-node-features') ?? '').split(','),
      ask: async (publish) => await ipfsPublish({ kind: 'ipfs-publish', partition: PARTITION, keys: PARTITION, publish }, deps),
      stop
    }
    started.push(running)
    return running
  }

  async function published<T extends IpfsPublished['op']> (node: Running, publish: Extract<IpfsPublishOp, { op: T }>): Promise<Extract<IpfsPublished, { op: T }>> {
    const reply = await node.ask(publish)
    if (!reply.ok) throw new Error(`${publish.op} failed: ${reply.failure}: ${reply.reason}`)
    return reply.published as Extract<IpfsPublished, { op: T }>
  }

  const keyName = async (node: Running): Promise<string> => (await published(node, { op: 'key-create', label: 'site' })).name

  it('tells the header of a plain keypair from bytes that only begin like one', () => {
    const keypair = Buffer.concat([PLAIN_KEYPAIR_HEADER, Buffer.alloc(KEYPAIR_BYTES, 7)])
    expect(holdsPlainKeypair(Buffer.concat([Buffer.alloc(100, 1), keypair, Buffer.alloc(9)]))).toBe(true)
    expect(holdsPlainKeypair(Buffer.concat([Buffer.alloc(100, 1), PLAIN_KEYPAIR_HEADER, Buffer.alloc(KEYPAIR_BYTES - 1)]))).toBe(false)
    expect(holdsPlainKeypair(Buffer.alloc(300, 1))).toBe(false)
  })

  it('starts with the arguments the host builds, keeps its keys sealed, and advertises it', { timeout: TEST_MS }, async () => {
    const secret = await secretFrom(keyring())
    expect(secret?.kept).toBe(true)
    expect(KEY_SECRET.test(secret?.value ?? '')).toBe(true)
    expect(keyring().has(IPFS_KEY_ID)).toBe(true)
    const args = nodeArguments(configFor(1, secret))
    expect(args).toContain('--publish')
    expect(args.slice(args.indexOf('--relay'), args.indexOf('--relay') + 2)).toEqual(['--relay', RELAY])
    expect(args.slice(args.indexOf('--key-secret'), args.indexOf('--key-secret') + 2)).toEqual(['--key-secret', secret?.value])
    expect(args).not.toContain('--keys-in-memory')

    const node = await startNode(secret)
    expect(node.features).toEqual(expect.arrayContaining(['ipns', 'provide', 'sealed-keys']))
    expect(await published(node, { op: 'publishing' })).toMatchObject({ keys: 'sealed', plainLeft: false })
    expect(existsSync(join(dataDir, KEYS_FILE))).toBe(true)
  })

  it('makes a key through the headers the host sends, and gives the same name for the same label', { timeout: TEST_MS }, async () => {
    const node = await startNode(await secretFrom(keyring()))
    sealedName = await keyName(node)
    expect(sealedName).toMatch(/^k51[0-9a-z]+$/)
    expect(await keyName(node)).toBe(sealedName)
    const listed = await published(node, { op: 'keys' })
    expect(listed.keys.map((key) => [key.label, key.name])).toEqual([['site', sealedName]])
    await node.stop()
  })

  it('leaves no plain keypair and no secret in any file of the data directory or in the host\'s vault', () => {
    const files = filesUnder(dataDir)
    expect(files.map((file) => file.slice(dataDir.length + 1))).toContain(KEYS_FILE)
    const secret = secrets[0] ?? ''
    expect(secret).not.toBe('')
    for (const file of files) {
      const bytes = readFileSync(file)
      expect(holdsPlainKeypair(bytes), `${file} holds a plain keypair`).toBe(false)
      expect(bytes.includes(secret), `${file} holds the secret`).toBe(false)
      expect(bytes.includes(Buffer.from(secret, 'hex')), `${file} holds the secret's bytes`).toBe(false)
    }
    const vault = readFileSync(vaultFile)
    expect(vault.length).toBeGreaterThan(0)
    expect(vault.includes(secret)).toBe(false)
    expect(vault.includes(Buffer.from(secret, 'hex'))).toBe(false)
  })

  it('finds the same key after a restart under a new seal made over the same vault file', { timeout: TEST_MS }, async () => {
    const secret = await secretFrom(keyring())
    expect(secret?.value).toBe(secrets[0])
    const node = await startNode(secret)
    expect(await published(node, { op: 'publishing' })).toMatchObject({ keys: 'sealed' })
    expect(await keyName(node)).toBe(sealedName)
    expect((await published(node, { op: 'keys' })).keys.map((key) => key.name)).toEqual([sealedName])
  })

  it('is locked under another secret: it answers unavailable, and the keys file is byte for byte what it was', { timeout: TEST_MS }, async () => {
    const before = sha256(readFileSync(join(dataDir, KEYS_FILE)))
    const other = await secretFrom(keyring(join(scratch, 'replaced-vault.json')))
    expect(other?.value).not.toBe(secrets[0])
    const node = await startNode(other)
    expect(await published(node, { op: 'publishing' })).toMatchObject({ keys: 'locked' })

    const refused = await node.ask({ op: 'key-create', label: 'site' })
    expect(refused).toMatchObject({ ok: false, failure: 'unavailable', reason: 'the node cannot open the keys it keeps' })
    expect(await node.ask({ op: 'keys' })).toMatchObject({ ok: false, failure: 'unavailable' })

    const raw = await fetch(`${node.endpoint}/orivon/ipns/keys`, {
      method: 'POST',
      headers: { 'x-orivon-keys': keyScopeOf(KEY_SCOPE_SALT, PARTITION), 'x-orivon-partition': partitionStoreKey(PARTITION_SALT, PARTITION), 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'site' })
    })
    expect(raw.status).toBe(503)
    expect(await raw.json()).toEqual({ error: 'keys-locked' })

    await node.stop()
    expect(sha256(readFileSync(join(dataDir, KEYS_FILE)))).toBe(before)
  })

  it('still finds the key under the right secret after a locked start', { timeout: TEST_MS }, async () => {
    const node = await startNode(await secretFrom(keyring()))
    expect(await keyName(node)).toBe(sealedName)
  })

  it('keeps the key when cached data is cleared', { timeout: TEST_MS }, async () => {
    expect(existsSync(join(dataDir, 'blocks.db'))).toBe(true)
    for (const name of IPFS_NODE_KEPT) rmSync(join(dataDir, name), { force: true })
    expect(existsSync(join(dataDir, 'blocks.db'))).toBe(false)
    const node = await startNode(await secretFrom(keyring()))
    expect(await keyName(node)).toBe(sealedName)
  })

  it('keeps its keys in memory when the secret would live for this run only, and leaves the keys file alone', { timeout: TEST_MS }, async () => {
    const before = sha256(readFileSync(join(dataDir, KEYS_FILE)))
    const session = await secretFrom(createCredentialVault({ path: join(scratch, 'private-vault.json'), storage: SESSION_ONLY_STORAGE }))
    expect(session?.kept).toBe(false)
    expect(nodeArguments(configFor(1, session))).toContain('--keys-in-memory')
    const node = await startNode(session)
    expect(await published(node, { op: 'publishing' })).toMatchObject({ keys: 'memory' })
    const name = await keyName(node)
    expect(name).toMatch(/^k51[0-9a-z]+$/)
    expect(name).not.toBe(sealedName)
    await node.stop()
    expect(sha256(readFileSync(join(dataDir, KEYS_FILE)))).toBe(before)
  })

  describe('started without --publish, as it is before the person\'s first yes to publishing', () => {
    const base = (node: Running): string => node.endpoint

    it('is given the same key argument and the same secret as a start that publishes, advertises the words of a node that dials out and no announce route, and opens the keys the publishing start made', { timeout: TEST_MS }, async () => {
      const secret = await secretFrom(keyring(), PLAIN)
      expect(secret?.value).toBe(secrets[0])
      const args = nodeArguments(configFor(1, secret, PLAIN))
      expect(args).not.toContain('--publish')
      expect(args.slice(args.indexOf('--key-secret'), args.indexOf('--key-secret') + 2)).toEqual(['--key-secret', secret?.value])

      const node = await startNode(secret, PLAIN)
      // The fixture node of the end-to-end suite advertises these words and answers the routes that go with them.
      expect([...node.features].sort()).toEqual(PLAIN_START_FEATURES.split(',').sort())
      expect(await published(node, { op: 'publishing' })).toMatchObject({ keys: 'sealed', plainLeft: false })
      expect(await keyName(node)).toBe(sealedName)
      expect((await published(node, { op: 'keys' })).keys.map((key) => key.name)).toEqual([sealedName])
      for (const publish of [{ op: 'provided' }, { op: 'provide', cid: CONTENT }, { op: 'unprovide', cid: CONTENT }] as const) {
        expect(await node.ask(publish), publish.op).toMatchObject({ ok: false, failure: 'unavailable' })
      }
      const addresses = await fetch(`${base(node)}/orivon/addresses`)
      expect(addresses.status).toBe(404)
      await addresses.body?.cancel()
    })

    it('keeps its keys in memory for a start whose secret lives for this run only, and still makes and lists a key', { timeout: TEST_MS }, async () => {
      const before = sha256(readFileSync(join(dataDir, KEYS_FILE)))
      const session = await secretFrom(createCredentialVault({ path: join(scratch, 'private-vault.json'), storage: SESSION_ONLY_STORAGE }), PLAIN)
      expect(session?.kept).toBe(false)
      expect(nodeArguments(configFor(1, session, PLAIN))).toContain('--keys-in-memory')
      const node = await startNode(session, PLAIN)
      expect(node.features).toEqual(expect.arrayContaining(['ipns', 'sealed-keys']))
      expect(await published(node, { op: 'publishing' })).toMatchObject({ keys: 'memory' })
      expect(await keyName(node)).not.toBe(sealedName)
      await node.stop()
      expect(sha256(readFileSync(join(dataDir, KEYS_FILE)))).toBe(before)
    })

    it('answers the publish of a name its own key holds early, with the put set, where the whole walk took seconds', { timeout: TEST_MS }, async () => {
      const node = await startNode(await secretFrom(keyring(), PLAIN), PLAIN)
      expect(node.features).toContain('ipns-publish-background')
      expect(await keyName(node)).toBe(sealedName)
      const added = await fetch(`${base(node)}/orivon/add`, {
        method: 'POST',
        headers: { 'x-orivon-partition': partitionStoreKey(PARTITION_SALT, PARTITION), 'content-type': 'application/octet-stream' },
        body: new TextEncoder().encode(`early publish ${String(Date.now())}`),
        signal: AbortSignal.timeout(30_000)
      })
      expect(added.status).toBe(200)
      const { cid } = await added.json() as { cid: string }
      const pinned = await fetch(`${base(node)}/orivon/pin/${cid}`, { method: 'POST', headers: { 'x-orivon-partition': partitionStoreKey(PARTITION_SALT, PARTITION) }, signal: AbortSignal.timeout(30_000) })
      expect(pinned.status).toBe(200)
      await pinned.body?.cancel()
      const before = Date.now()
      const named = await published(node, { op: 'name-publish', label: 'site', cid })
      expect(Date.now() - before).toBeLessThan(2000)
      expect(named).toMatchObject({ name: sealedName, cid, sequence: expect.any(Number) })
      expect(['done', 'pending']).toContain(named.put)
    })

    /** The pin of a CID in the partition, and the content id of bytes nobody on the network holds. */
    const pinOf = async (node: Running, cid: string, signal?: AbortSignal): Promise<Response> =>
      await fetch(`${base(node)}/orivon/pin/${cid}`, { method: 'POST', headers: { 'x-orivon-partition': partitionStoreKey(PARTITION_SALT, PARTITION) }, ...(signal === undefined ? {} : { signal }) })
    const heldBy = async (node: Running): Promise<string> => {
      const added = await fetch(`${base(node)}/orivon/add`, {
        method: 'POST',
        headers: { 'x-orivon-partition': partitionStoreKey(PARTITION_SALT, PARTITION), 'content-type': 'application/octet-stream' },
        body: new TextEncoder().encode(`held by the node ${String(Date.now())}`),
        signal: AbortSignal.timeout(30_000)
      })
      expect(added.status).toBe(200)
      return ((await added.json()) as { cid: string }).cid
    }
    const nobodyHas = async (): Promise<string> => CID.createV1(0x55, await multihashSha256.digest(new TextEncoder().encode(`nobody has this ${String(Date.now())} ${String(Math.random())}`))).toString()

    it('holds its one pin turn while a pin runs, and frees it at once when the request of that pin is dropped', { timeout: TEST_MS }, async () => {
      const node = await startNode(await secretFrom(keyring(), PLAIN), PLAIN)
      const held = await heldBy(node)
      const dropped = new AbortController()
      const running = pinOf(node, await nobodyHas(), dropped.signal).catch(() => undefined)
      await sleep(2000)
      const busy = await pinOf(node, held)
      expect(busy.status).toBe(429)
      await busy.body?.cancel()
      dropped.abort()
      await running
      let status = 0
      for (const attempt of [0, 1, 2, 3, 4]) {
        const next = await pinOf(node, held)
        status = next.status
        await next.body?.cancel()
        if (status !== 429) break
        await sleep(100 * (attempt + 1))
      }
      expect(status).toBe(200)
    })

    it('ends a pin of content nobody has when no block has landed for its stall window, and tells what it could not find', { timeout: TEST_MS }, async () => {
      const node = await startNode(await secretFrom(keyring(), PLAIN), PLAIN)
      const before = Date.now()
      const answered = await pinOf(node, await nobodyHas(), AbortSignal.timeout(150_000))
      const took = Date.now() - before
      expect(answered.status).toBe(404)
      expect(await answered.text()).toContain('no provider')
      expect(took).toBeGreaterThan(20_000)
      expect(took).toBeLessThan(120_000)
    })

    it('refuses at once a pin of content under a hash it cannot check, and says why', { timeout: TEST_MS }, async () => {
      const node = await startNode(await secretFrom(keyring(), PLAIN), PLAIN)
      const blake2b256 = 0xb220
      const answered = await pinOf(node, CID.createV1(0x55, digestOf(blake2b256, new Uint8Array(32))).toString(), AbortSignal.timeout(20_000))
      expect(answered.status).toBe(400)
      expect(await answered.text()).toContain('sha2-256')
    })

    it('puts a record somebody else signed once, says who provides a content id, and says a name has no record only after it looked', { timeout: TEST_MS }, async () => {
      const node = await startNode(await secretFrom(keyring(), PLAIN), PLAIN)
      const key = await generateKeyPair('Ed25519')
      const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
      const record = marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${CONTENT}`, 1n, 60 * 60 * 1000))

      const put = await fetch(`${base(node)}/orivon/ipns/put`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, record: Buffer.from(record).toString('base64'), republishSeconds: 0, background: true }),
        signal: AbortSignal.timeout(60_000)
      })
      expect(put.status).toBe(200)
      const said = await put.json() as { name: string, sequence: number, republishSeconds: number, put: string }
      expect(said).toMatchObject({ name, sequence: 1, republishSeconds: 0 })
      expect(['done', 'pending']).toContain(said.put)

      // A record put once takes no place in the list of what the node keeps put again.
      const kept = await fetch(`${base(node)}/orivon/ipns/kept`, { signal: AbortSignal.timeout(10_000) })
      expect(kept.status).toBe(200)
      expect(await kept.json()).toMatchObject({ kept: expect.any(Array) })

      const providers = await fetch(`${base(node)}/orivon/providers/${CONTENT}?timeoutMs=20000&max=3`, { signal: AbortSignal.timeout(60_000) })
      expect(providers.status).toBe(200)
      expect(await providers.json()).toMatchObject({ providers: expect.any(Array), complete: expect.any(Boolean) })

      expect(node.features).toContain('ipns-not-found-checked')
      const unknown = await generateKeyPair('Ed25519')
      const unknownName = CID.createV1(0x72, unknown.publicKey.toMultihash()).toString(base36)
      const lookup = await fetch(`${base(node)}/ipns/${unknownName}?format=ipns-record`, { signal: AbortSignal.timeout(120_000) })
      await lookup.body?.cancel()
      // 404 is said of a lookup that ran to its end; one that timed out or reached no peer is a 504, which a reader never takes for "no record". This run has the network.
      expect(lookup.status).toBe(404)
    })
  })

  it('wrote no secret into any line the node printed', () => {
    expect(secrets.length).toBeGreaterThan(1)
    expect(output.length).toBeGreaterThan(0)
    const printed = output.join('\n')
    for (const secret of secrets) expect(printed.includes(secret)).toBe(false)
  })
})
