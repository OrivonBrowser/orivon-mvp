import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GUEST_DATA_DIR } from '../../../../protocols/local-node/kind.js'
import { CHAIN_ENDPOINT_PLACEHOLDER, CONFIG_FILE, chainConfigured, nodeArguments, nodeYaml } from '../config.js'
import { prepareDataDir } from '../data-dir.js'
import { KEYS_DIR, KEYSTORE_FILE, SESSION_DIR, newSecretKey, openKey, sealKey } from '../../../../protocols/swarm-node/node-key.js'

let directory: string

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'swarm-node-config-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

const PASSWORD = 'a'.repeat(48)
const KEPT = { value: PASSWORD, kept: true }
const RUN_ONLY = { value: 'b'.repeat(48), kept: false }

describe('nodeYaml', () => {
  it('is a light node on mainnet that pays no one and stakes nothing, with a chain configured, its API on loopback at the given port', () => {
    const lines = nodeYaml(24_242, true).trim().split('\n')
    expect(lines).toEqual([
      'api-addr: 127.0.0.1:24242',
      'mainnet: true',
      'swap-enable: false',
      `blockchain-rpc-endpoint: ${CHAIN_ENDPOINT_PLACEHOLDER}`,
      `data-dir: ${GUEST_DATA_DIR}`,
      'full-node: false',
      'storage-incentives-enable: false',
      'skip-postage-snapshot: true'
    ])
  })

  it('keeps the identity of a run whose key cannot be kept in its own folder', () => {
    expect(nodeYaml(24_242, false)).toContain(`data-dir: ${GUEST_DATA_DIR}/${SESSION_DIR}\n`)
  })

  it('holds no password, whatever key it is written for', () => {
    expect(nodeYaml(24_242, true)).not.toMatch(/password/i)
    expect(nodeYaml(24_242, false)).not.toMatch(/password/i)
  })

  it('points the chain at a name that never resolves', () => {
    expect(new URL(CHAIN_ENDPOINT_PLACEHOLDER).hostname.endsWith('.invalid')).toBe(true)
  })

  it.each([0, -1, 65_536, 1.5, Number.NaN])('refuses the port %s', (port) => {
    expect(() => nodeYaml(port, true)).toThrow(RangeError)
  })

  it('says a chain is configured', () => {
    expect(chainConfigured()).toBe(true)
  })
})

describe('nodeArguments', () => {
  it('names the program, reads the config from the data directory and hands over the password', () => {
    const args = nodeArguments({ secret: KEPT })
    expect(args.slice(0, 3)).toEqual(['swarm-node', `--config=${GUEST_DATA_DIR}/${CONFIG_FILE}`, `--password=${PASSWORD}`])
  })

  it.each([
    ['opens no control socket', '--no-control-socket'],
    ['opens no chunk database, so a pin has nowhere to be kept', '--no-disk-cache'],
    ['deploys and tops up no chequebook by itself', '--no-auto-chequebook'],
    ['starts no upload job found on disk', '--no-resume-uploads'],
    ['scans no wallet history (an empty logs RPC address)', '--gnosis-logs-rpc-url='],
    ['keeps 250 peers', '--target-peers=250']
  ])('%s', (_what, argument) => {
    expect(nodeArguments({ secret: KEPT })).toContain(argument)
  })

  it('gives the node no signing key of its own to use: none of the options that name one is passed', () => {
    const text = nodeArguments({ secret: KEPT }).join(' ')
    for (const option of ['--chequebook', '--swap-key', '--postage-batch', '--postage-owner-key', '--swap-enable', '--full-node', '--storage-incentives-enable']) {
      expect(text).not.toContain(option)
    }
  })

  it('keeps the peers of a run whose key dies with it in the data directory, and only then', () => {
    expect(nodeArguments({ secret: RUN_ONLY })).toContain(`--peers-file=${GUEST_DATA_DIR}/peers.json`)
    expect(nodeArguments({ secret: KEPT }).some((argument) => argument.startsWith('--peers-file'))).toBe(false)
  })

  it.each(['', 'short', 'has space', 'ABCDEF0123456789ABCDEF', 'a\nmainnet: false'])('refuses the password %j, which no generated one is', (value) => {
    expect(() => nodeArguments({ secret: { value, kept: true } })).toThrow(RangeError)
  })

  it('makes a password for a start that was handed none, and the same one every time in this process', () => {
    const first = nodeArguments({}).find((argument) => argument.startsWith('--password='))
    expect(first).toMatch(/^--password=[0-9a-f]{48}$/)
    expect(nodeArguments({}).find((argument) => argument.startsWith('--password='))).toBe(first)
  })
})

describe('prepareDataDir', () => {
  it('makes the directory, the key and the YAML, readable by the owner only, and writes no password', async () => {
    const data = join(directory, 'nested', 'node')
    await prepareDataDir(data, 24_242, KEPT)
    expect(await readFile(join(data, CONFIG_FILE), 'utf8')).toBe(nodeYaml(24_242, true))
    const key = await openKey(await readFile(join(data, KEYS_DIR, KEYSTORE_FILE), 'utf8'), PASSWORD)
    expect(key).toHaveLength(32)
    if (process.platform !== 'win32') {
      expect((await stat(join(data, KEYS_DIR, KEYSTORE_FILE))).mode & 0o077).toBe(0)
      expect((await stat(join(data, CONFIG_FILE))).mode & 0o077).toBe(0)
    }
    for (const file of await readdir(data, { recursive: true })) {
      const path = join(data, file)
      if ((await stat(path)).isFile()) expect(await readFile(path, 'utf8')).not.toContain(PASSWORD)
    }
  })

  it('keeps the key and rewrites the YAML for a new port', async () => {
    await prepareDataDir(directory, 24_242, KEPT)
    const first = await readFile(join(directory, KEYS_DIR, KEYSTORE_FILE), 'utf8')
    await prepareDataDir(directory, 25_000, KEPT)
    expect(await readFile(join(directory, KEYS_DIR, KEYSTORE_FILE), 'utf8')).toBe(first)
    expect(await readFile(join(directory, CONFIG_FILE), 'utf8')).toContain('127.0.0.1:25000')
  })

  it('puts a run-only key in its own folder, new at every start, and never touches the kept one', async () => {
    await prepareDataDir(directory, 24_242, KEPT)
    const kept = await readFile(join(directory, KEYS_DIR, KEYSTORE_FILE), 'utf8')
    await prepareDataDir(directory, 24_242, RUN_ONLY)
    const file = join(directory, SESSION_DIR, KEYS_DIR, KEYSTORE_FILE)
    const first = await openKey(await readFile(file, 'utf8'), RUN_ONLY.value)
    expect(first).toHaveLength(32)
    expect(await readFile(join(directory, CONFIG_FILE), 'utf8')).toBe(nodeYaml(24_242, false))
    await prepareDataDir(directory, 24_242, RUN_ONLY)
    expect(await openKey(await readFile(file, 'utf8'), RUN_ONLY.value)).not.toEqual(first)
    expect(await readFile(join(directory, KEYS_DIR, KEYSTORE_FILE), 'utf8')).toBe(kept)
  })

  it('removes the folder of a run-only key once a kept key is back', async () => {
    await prepareDataDir(directory, 24_242, RUN_ONLY)
    await prepareDataDir(directory, 24_242, KEPT)
    expect(await readdir(directory)).not.toContain(SESSION_DIR)
  })

  it('moves a plain key into the keystore and deletes the plain files', async () => {
    const key = newSecretKey()
    const hex = Buffer.from(key).toString('hex')
    await writeFile(join(directory, 'identity.json'), JSON.stringify({ signing_key: hex, nonce: 'n' }))
    await writeFile(join(directory, 'signing.key'), hex)
    await prepareDataDir(directory, 24_242, KEPT)
    expect(await openKey(await readFile(join(directory, KEYS_DIR, KEYSTORE_FILE), 'utf8'), PASSWORD)).toEqual(Buffer.from(key))
    const left = await readdir(directory)
    expect(left).not.toContain('identity.json')
    expect(left).not.toContain('signing.key')
  })

  it('keeps a plain key when the key cannot be kept, and makes a new one for the run', async () => {
    const hex = Buffer.from(newSecretKey()).toString('hex')
    await writeFile(join(directory, 'signing.key'), hex)
    await prepareDataDir(directory, 24_242, RUN_ONLY)
    expect(await readFile(join(directory, 'signing.key'), 'utf8')).toBe(hex)
    const made = await openKey(await readFile(join(directory, SESSION_DIR, KEYS_DIR, KEYSTORE_FILE), 'utf8'), RUN_ONLY.value)
    expect(Buffer.from(made ?? []).toString('hex')).not.toBe(hex)
  })

  it('sets a keystore the password does not open aside, keeps it, and never deletes it', async () => {
    const other = await sealKey(newSecretKey(), 'c'.repeat(48))
    await mkdir(join(directory, KEYS_DIR), { recursive: true })
    await writeFile(join(directory, KEYS_DIR, KEYSTORE_FILE), other)
    await prepareDataDir(directory, 24_242, KEPT)
    const files = await readdir(join(directory, KEYS_DIR))
    expect(files).toContain(`${KEYSTORE_FILE}.unopened`)
    expect(await readFile(join(directory, KEYS_DIR, `${KEYSTORE_FILE}.unopened`), 'utf8')).toBe(other)
    expect(await openKey(await readFile(join(directory, KEYS_DIR, KEYSTORE_FILE), 'utf8'), PASSWORD)).toHaveLength(32)
  })
})
