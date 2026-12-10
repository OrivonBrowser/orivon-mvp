import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codeGrantStorageFor, nodeCodeGrantStorage } from '../../../broker/grants/node-code-grant-storage.js'
import { nodeLedgerStorage } from '../../../broker/grants/node-ledger-storage.js'
import { originHash } from '../../../broker/grants/origin-hash.js'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import { replaceActive, setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { hostPartition } from '../../integration-host/host-partition.js'
import { bundleFolder } from '../../integrations/bundle-folder.js'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { createPackageNames } from '../../integrations/package-names.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import type { RevocationList } from '../../../integrations/revocations.js'
import { readCachedRevocations, revocationsInForce, writeCachedRevocations } from '../../integrations/revocation-store.js'
import { chooseHandler } from '../../integrations/link-scheme-rows.js'
import { widgetRow } from '../../newtab/tests/widget-fixtures.js'
import { builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, resolverDeclaration } from '../../integrations/tests/support.js'
import { ACCOUNT_KEYS_FILE, createAccountKeyPins } from '../../wallet/account-key-pins.js'
import { grantAtInstall } from '../../integrations/principal-grants.js'
import { registerInstalledPrincipals } from '../../integrations/principal-manifest.js'
import { followProfile, readPrivateSource } from '../../integrations/private-follow.js'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { copyPrivateIntegrations } from '../private-integrations.js'

const ORIGIN = 'https://site.example'
const ROW = { code: 'ETH_NET_0_1_READONLY', group: 'read', grantedAt: 5, askedAtInstall: true }
const messages: string[] = []
const log = (message: string): void => { messages.push(message) }

let root: string
let from: string
let into: string
beforeEach(() => {
  messages.length = 0
  root = mkdtempSync(join(tmpdir(), 'orivon-private-integrations-'))
  from = join(root, 'profile')
  into = join(root, 'private')
  mkdirSync(from, { recursive: true })
  mkdirSync(into, { recursive: true })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log })
const principalOf = (declaration: Integration, origin = ORIGIN): string => integrationPrincipal(origin, declaration.id) ?? ''
const codesFile = (folder: string, principal: string): string => join(folder, 'grants', originHash(principal), 'codes.json')

/** Installs `declaration` in the profile, with its record and a code grant, and sets its switch and state. */
function install (declaration: Integration, key: string, options: { allow?: boolean, state?: 'on' | 'off', origin?: string, withCodes?: boolean, builtIns?: readonly NewBuiltIn[] } = {}): void {
  const origin = options.origin ?? ORIGIN
  const service = open(from)
  if (options.builtIns !== undefined) service.seedBuiltIns(options.builtIns)
  expect(service.install(installed(declaration, key, origin)).ok).toBe(true)
  if (options.allow !== undefined) service.setPrivateWindows(`${origin}#${declaration.id}`, options.allow)
  if (options.state === 'off') service.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === `${origin}#${declaration.id}` ? { ...entry, state: 'off' as const } : entry) }))
  service.grants.put(grantFor(declaration, origin))
  if (options.withCodes !== false) nodeCodeGrantStorage(from).write(principalOf(declaration, origin), [ROW])
}

/** Gives the integration's record the bundle hash of its site, and the site's bundle folder some files and a half-done download. */
function holdBundle (declaration: Integration, origin = ORIGIN): string {
  const service = open(from)
  const record = service.grants.get(principalOf(declaration, origin))
  if (record === undefined) throw new Error('no record')
  service.grants.put({ ...record, bundleHash: `sha256:${'a'.repeat(64)}` })
  const folder = bundleFolder(from, origin)
  mkdirSync(join(folder, 'assets', 'std'), { recursive: true })
  mkdirSync(join(folder, 'staging'), { recursive: true })
  writeFileSync(join(folder, 'pin.json'), '{}')
  writeFileSync(join(folder, 'assets', 'std', 'module.json'), '{"v":1}')
  writeFileSync(join(folder, 'staging', 'half'), 'x')
  return folder
}

const node = nodeDeclaration('node', ['IPFS_0_1'])
const wallet = cryptoDeclaration('wallet', ['BTC_0_1'])

describe('the integrations a private session starts with', () => {
  it('are the installed ones whose switch is on, with their record and the code grants of their own principal', () => {
    install(node, 'IPFS_0_1', { allow: true })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#node'])

    const session = open(into, true)
    expect(session.entries().map((entry) => entry.id)).toEqual(['https://site.example#node'])
    expect(session.grants.list().map((record) => record.principal)).toEqual([principalOf(node)])
    expect(codeGrantStorageFor(into, true).read(principalOf(node))).toEqual([ROW])
    expect(messages).toEqual([])
  })

  it('record the folder they were copied from, and a window opened from a private one names the profile the first copy came from', () => {
    install(node, 'IPFS_0_1', { allow: true })
    copyPrivateIntegrations(from, into, { log })
    expect(readPrivateSource(into)).toBe(from)
    const grandchild = join(root, 'grandchild')
    mkdirSync(grandchild, { recursive: true })
    expect(copyPrivateIntegrations(into, grandchild, { log })).toEqual(['https://site.example#node'])
    expect(readPrivateSource(grandchild)).toBe(from)
  })

  it('record no source when nothing was carried', () => {
    install(node, 'IPFS_0_1', { allow: false })
    copyPrivateIntegrations(from, into, { log })
    expect(readPrivateSource(into)).toBeUndefined()
  })

  it('carry the keys an allowed Account answered first, so the private window holds it to them, and write none back', () => {
    const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
    const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [descriptor] }
    install(ledger, 'account', { allow: true, withCodes: false })
    const name = 'one\nsecp256k1-ecdsa\nm/44\'/60\'/0\'/0/0'
    const key = Uint8Array.from({ length: 33 }, (_unused, at) => at + 1)
    createAccountKeyPins({ dir: join(from, 'wallet'), log }).put(principalOf(ledger), name, key)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#ledger'])
    const session = createAccountKeyPins({ dir: join(into, 'wallet'), writable: false, log })
    expect(session.get(principalOf(ledger), name)).toEqual(key)
    expect(messages).toEqual([])
  })

  it('carry no keys when no Account is carried, and go on without them when the file cannot be copied', () => {
    install(node, 'IPFS_0_1', { allow: true })
    createAccountKeyPins({ dir: join(from, 'wallet'), log }).put(principalOf(node), 'one\nsecp256k1-ecdsa\nm/1', Uint8Array.from({ length: 33 }, () => 2))
    copyPrivateIntegrations(from, into, { log })
    expect(existsSync(join(into, 'wallet', ACCOUNT_KEYS_FILE))).toBe(false)
    const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]] }
    install(ledger, 'account', { allow: true, withCodes: false })
    const copied = copyPrivateIntegrations(from, into, { log, copyFile: (source, target) => { if (target.endsWith(ACCOUNT_KEYS_FILE)) throw new Error('EBUSY'); copyFileSync(source, target) } })
    expect(copied).toContain('https://site.example#ledger')
    expect(messages.some((message) => message.includes('keys installed Accounts answered first could not be copied'))).toBe(true)
  })

  const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]] }
  const NAME = 'one\nsecp256k1-ecdsa\nm/44\'/60\'/0\'/0/0'
  const K1 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 1)
  const K2 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 90)

  /** What a private window that reads the keys it was given does when the Account answers `key` for a path it holds none for. */
  const privatePins = () => createAccountKeyPins({ dir: join(into, 'wallet'), writable: false, log })

  it('hold the Account to no key in the private window when the profile\'s file cannot be copied, never to the first key it answers there', () => {
    install(ledger, 'account', { allow: true, withCodes: false })
    createAccountKeyPins({ dir: join(from, 'wallet'), log }).put(principalOf(ledger), NAME, K1)
    const copied = copyPrivateIntegrations(from, into, { log, copyFile: (source, target) => { if (target.endsWith(ACCOUNT_KEYS_FILE)) throw new Error('EBUSY'); copyFileSync(source, target) } })
    expect(copied).toEqual(['https://site.example#ledger'])
    const pins = privatePins()
    expect(pins.blocked()).toEqual({ cause: 'form' })
    expect(pins.get(principalOf(ledger), NAME)).toBeUndefined()
    expect(pins.put(principalOf(ledger), NAME, K2)).toBe(false)
    expect(pins.heldBack(principalOf(ledger))).toMatch(/private window/)
    expect(readFileSync(join(from, 'wallet', ACCOUNT_KEYS_FILE), 'utf8')).toContain(Buffer.from(K1).toString('hex'))
  })

  it('hold the Account to no key in the private window when the profile\'s file is a link or a folder, which is not copied', () => {
    install(ledger, 'account', { allow: true, withCodes: false })
    mkdirSync(join(from, 'wallet'), { recursive: true })
    writeFileSync(join(root, 'elsewhere.json'), '{"version":1,"pins":{},"changed":[]}')
    symlinkSync(join(root, 'elsewhere.json'), join(from, 'wallet', ACCOUNT_KEYS_FILE))
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#ledger'])
    expect(privatePins().blocked()).toEqual({ cause: 'form' })
    expect(privatePins().put(principalOf(ledger), NAME, K2)).toBe(false)
    rmSync(join(from, 'wallet', ACCOUNT_KEYS_FILE))
    rmSync(join(into, 'wallet'), { recursive: true, force: true })
    mkdirSync(join(from, 'wallet', ACCOUNT_KEYS_FILE))
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#ledger'])
    expect(privatePins().put(principalOf(ledger), NAME, K2)).toBe(false)
  })

  it('leave the private window to learn the first key an Account answers when the profile has no file of keys at all', () => {
    install(ledger, 'account', { allow: true, withCodes: false })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#ledger'])
    expect(existsSync(join(into, 'wallet', ACCOUNT_KEYS_FILE))).toBe(false)
    const pins = privatePins()
    expect(pins.blocked()).toBeUndefined()
    expect(pins.put(principalOf(ledger), NAME, K2)).toBe(true)
    expect(pins.get(principalOf(ledger), NAME)).toEqual(K2)
  })

  it('carry the block on to the private window opened from a private window', () => {
    install(ledger, 'account', { allow: true, withCodes: false })
    mkdirSync(join(from, 'wallet', ACCOUNT_KEYS_FILE), { recursive: true })
    copyPrivateIntegrations(from, into, { log })
    const grandchild = join(root, 'grandchild')
    mkdirSync(grandchild, { recursive: true })
    expect(copyPrivateIntegrations(into, grandchild, { log })).toEqual(['https://site.example#ledger'])
    expect(createAccountKeyPins({ dir: join(grandchild, 'wallet'), writable: false, log }).blocked()).toEqual({ cause: 'form' })
  })

  it('copy an allowed Account that declares USB devices as any other, with its record and no device grant of the ledger', () => {
    const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
    const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [descriptor], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } }
    install(ledger, 'account', { allow: true, withCodes: false })
    const service = open(from)
    expect(service.grants.get(principalOf(ledger))).toBeDefined()
    const copied = copyPrivateIntegrations(from, into, { log })
    expect(messages).toEqual([])
    expect(copied).toEqual(['https://site.example#ledger'])
    expect(open(into, true).grants.get(principalOf(ledger))).toBeDefined()
  })

  describe('an Account that asks for USB devices and the camera', () => {
    const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
    const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [descriptor], capabilities: { media: { camera: true }, devices: { hid: [{ vendorId: 0x2c97 }] } } }
    const rowsOf = (folder: string, declaration: Integration): Record<string, { patterns: readonly string[] }> | undefined => nodeLedgerStorage(folder).readGrants(principalOf(declaration)) as Record<string, { patterns: readonly string[] }> | undefined
    /** The profile holds the Account as an install leaves it: its record, and its kinds in the ledger. */
    const holdBoth = async (declaration: Integration = signer): Promise<void> => {
      install(declaration, 'account', { allow: true, withCodes: false })
      await grantAtInstall(createBroker(baseDeps({ ledgerStorage: nodeLedgerStorage(from) })), principalOf(declaration), declaration as AccountIntegration, '1.0.0', ['media.camera', 'devices.hid'])
    }

    it('is carried with the capability grants the ledger holds for it, the kinds and their patterns, and no path the person picked', async () => {
      await holdBoth()
      nodeLedgerStorage(from).writePickedPaths(principalOf(signer), { one: { kind: 'file', path: '/home/person/secret.txt', pickedAt: 1 } })
      expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#signer'])
      expect(messages).toEqual([])
      expect(rowsOf(into, signer)).toEqual(rowsOf(from, signer))
      expect(Object.keys(rowsOf(into, signer) ?? {}).sort()).toEqual(['devices.hid', 'media.camera'])
      expect(rowsOf(into, signer)?.['devices.hid']?.patterns).toEqual(['vendor=2c97'])
      expect(nodeLedgerStorage(into).readPickedPaths(principalOf(signer))).toBeUndefined()
    })

    it('holds in the private window what the profile held, once its broker registers the copy, and nothing the profile did not', async () => {
      await holdBoth()
      nodeLedgerStorage(from).writeGrants(principalOf(signer), { 'media.camera': { patterns: [], grantedAt: 1 } })
      expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#signer'])
      const broker = createBroker(baseDeps({ ledgerStorage: nodeLedgerStorage(into) }))
      await registerInstalledPrincipals({ integrations: open(into, true), broker })
      expect(broker.app.grantedPatternsSync(principalOf(signer), 'media.camera')).toEqual([])
      expect(broker.app.grantedPatternsSync(principalOf(signer), 'devices.hid')).toBeUndefined()
    })

    it('carries no ledger row of an integration that stays behind, nor of a site', async () => {
      await holdBoth()
      install(node, 'IPFS_0_1', { allow: false })
      nodeLedgerStorage(from).writeGrants(principalOf(node), { 'fs': { patterns: [], grantedAt: 1 } })
      nodeLedgerStorage(from).writeGrants(ORIGIN, { 'fs': { patterns: [], grantedAt: 1 } })
      expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#signer'])
      expect(rowsOf(into, node)).toBeUndefined()
      expect(nodeLedgerStorage(into).readGrants(ORIGIN)).toBeUndefined()
    })

    it('is carried without a row when the ledger holds none for it', () => {
      install(signer, 'account', { allow: true, withCodes: false })
      expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#signer'])
      expect(rowsOf(into, signer)).toBeUndefined()
    })

    it('is left out whole when its rows cannot be written, and the others are still carried', async () => {
      install(node, 'IPFS_0_1', { allow: true, withCodes: false })
      await holdBoth()
      const copied = copyPrivateIntegrations(from, into, { log, copyRows: (_source, _target, principal) => { if (principal === principalOf(signer)) throw new Error('EBUSY: the file is open in the profile\'s process') } })
      expect(copied).toEqual(['https://site.example#node'])
      expect(messages.filter((message) => message.includes('https://site.example#signer'))).toHaveLength(1)
      expect(existsSync(codesFile(into, principalOf(signer)))).toBe(false)
    })

    it('has its rows end in the private window when the profile ends them, through the broker that registered the copy', async () => {
      await holdBoth()
      expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#signer'])
      const session = open(into, true)
      const broker = createBroker(baseDeps({ ledgerStorage: nodeLedgerStorage(into) }))
      await registerInstalledPrincipals({ integrations: session, broker })
      const follow = followProfile({ userData: into, integrations: session, ledger: () => broker, log })
      follow?.check()
      expect(broker.app.grantedPatternsSync(principalOf(signer), 'media.camera')).toEqual([])
      expect(broker.app.grantedPatternsSync(principalOf(signer), 'devices.hid')).toEqual(['vendor=2c97'])
      nodeLedgerStorage(from).writeGrants(principalOf(signer), { 'devices.hid': { patterns: ['vendor=2c97'], grantedAt: 1 } })
      follow?.check()
      expect(broker.app.grantedPatternsSync(principalOf(signer), 'media.camera')).toBeUndefined()
      expect(broker.app.grantedPatternsSync(principalOf(signer), 'devices.hid')).toEqual(['vendor=2c97'])
      expect(messages).toEqual([])
    })
  })

  describe('an installed Account', () => {
    const account: AccountIntegration = { type: 'account', id: 'acct', name: 'Savings', descriptors: [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/9\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 4096 } }] }
    const sessionOf = (folder: string): string => join(folder, 'Partitions', (hostPartition(ORIGIN, 'acct') ?? '').replace('persist:', ''))
    const hold = (): void => {
      const session = sessionOf(from)
      mkdirSync(join(session, 'IndexedDB', 'https_site.example_0.indexeddb.leveldb'), { recursive: true })
      writeFileSync(join(session, 'IndexedDB', 'https_site.example_0.indexeddb.leveldb', '000003.log'), 'keys')
      writeFileSync(join(session, 'IndexedDB', 'https_site.example_0.indexeddb.leveldb', 'LOCK'), '')
      mkdirSync(join(session, 'Local Storage', 'leveldb'), { recursive: true })
      writeFileSync(join(session, 'Local Storage', 'leveldb', '000003.log'), 'prefs')
      mkdirSync(join(session, 'Cache'), { recursive: true })
      writeFileSync(join(session, 'Cache', 'data'), 'cached')
      writeFileSync(join(session, 'Cookies'), 'cookies')
    }

    it('takes a copy of its own databases along, never its caches, cookies or a LOCK file', () => {
      install(account, 'account', { allow: true, withCodes: false })
      hold()
      expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#acct'])
      const session = sessionOf(into)
      expect(readFileSync(join(session, 'IndexedDB', 'https_site.example_0.indexeddb.leveldb', '000003.log'), 'utf8')).toBe('keys')
      expect(readFileSync(join(session, 'Local Storage', 'leveldb', '000003.log'), 'utf8')).toBe('prefs')
      expect(existsSync(join(session, 'IndexedDB', 'https_site.example_0.indexeddb.leveldb', 'LOCK'))).toBe(false)
      expect(existsSync(join(session, 'Cache'))).toBe(false)
      expect(existsSync(join(session, 'Cookies'))).toBe(false)
      expect(messages).toEqual([])
    })

    it('leaves the profile\'s own storage as it was, and copies nothing for an Account that is not let in', () => {
      install(account, 'account', { withCodes: false })
      hold()
      expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
      expect(existsSync(join(into, 'Partitions'))).toBe(false)
      expect(readFileSync(join(sessionOf(from), 'IndexedDB', 'https_site.example_0.indexeddb.leveldb', '000003.log'), 'utf8')).toBe('keys')
    })

    it('is left out whole when its storage cannot be copied, and the others are still carried', () => {
      install(node, 'IPFS_0_1', { allow: true })
      install(account, 'account', { allow: true, withCodes: false })
      hold()
      const copied = copyPrivateIntegrations(from, into, { log, copyStorage: () => { throw new Error('EBUSY: the file is open in the profile\'s process') } })
      expect(copied).toEqual(['https://site.example#node'])
      expect(existsSync(sessionOf(into))).toBe(false)
      expect(messages).toHaveLength(1)
      expect(messages[0]).toContain('https://site.example#acct')
    })

    it('is carried with no storage when it never wrote any', () => {
      install(account, 'account', { allow: true, withCodes: false })
      expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#acct'])
      expect(existsSync(sessionOf(into))).toBe(false)
    })
  })

  it('leave out an integration whose switch was never answered or is off', () => {
    install(node, 'IPFS_0_1')
    install(wallet, 'BTC_0_1', { allow: false })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(readdirSync(into)).toEqual(['integrations'])
    expect(readdirSync(join(into, 'integrations'))).toEqual(['installed.json'])
    expect(open(into, true).entries()).toEqual([])
  })

  it('carry an allowed widget as the row it is, and leave a widget the person did not let in', () => {
    const service = open(from)
    const clock = widgetRow({ id: 'clock', name: 'Clock', entry: 'clock.html' })
    expect(service.change((entries) => ({ ok: true, entries: [...entries, widgetRow(), { ...clock, privateWindows: true }] })).ok).toBe(true)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([clock.id])
    expect(open(into, true).entries().map((entry) => entry.id)).toEqual([clock.id])
    expect(open(into, true).entries()[0]?.widget).toEqual(clock.widget)
    expect(messages).toEqual([])
  })

  it('never carry a payment integration, whatever its record says, nor its code grants', () => {
    const swap: Integration = { type: 'payment', id: 'swap', name: 'Swap', legs: ['swap:ETH>USDC'] }
    install(swap, 'payment')
    install(node, 'IPFS_0_1', { allow: true })
    open(from).change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === 'https://site.example#swap' ? { ...entry, privateWindows: true } : entry) }))
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#node'])
    const session = open(into, true)
    expect(session.entries().map((entry) => entry.id)).toEqual(['https://site.example#node'])
    expect(session.entries().some((entry) => entry.type === 'payment')).toBe(false)
    expect(session.grants.get(principalOf(swap))).toBeUndefined()
    expect(existsSync(codesFile(into, principalOf(swap)))).toBe(false)
    expect(messages).toEqual([])
  })

  it('leave out a row that is off and keep the integration\'s others', () => {
    install(node, 'IPFS_0_1', { allow: true, state: 'off' })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(existsSync(codesFile(into, principalOf(node)))).toBe(false)
  })

  it('never copy the code grants of a site, nor of an integration that stays behind', () => {
    install(node, 'IPFS_0_1', { allow: true })
    install(wallet, 'BTC_0_1')
    nodeCodeGrantStorage(from).write(ORIGIN, [ROW])
    nodeCodeGrantStorage(from).write('https://other.example', [ROW])
    copyPrivateIntegrations(from, into, { log })
    expect(readdirSync(join(into, 'grants'))).toEqual([originHash(principalOf(node))])
    expect(existsSync(codesFile(into, ORIGIN))).toBe(false)
    expect(existsSync(codesFile(into, principalOf(wallet)))).toBe(false)
    const records = open(into, true).grants.list()
    expect(records.map((record) => record.principal)).toEqual([principalOf(node)])
  })

  it('copy an integration that was never given a code grant', () => {
    install(node, 'IPFS_0_1', { allow: true, withCodes: false })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#node'])
    expect(existsSync(join(into, 'grants'))).toBe(false)
  })

  it('leave out the integration whose file cannot be copied, and still carry the others', () => {
    install(node, 'IPFS_0_1', { allow: true })
    install(wallet, 'BTC_0_1', { allow: true })
    const copied = copyPrivateIntegrations(from, into, {
      log,
      copyFile: (source, target) => {
        if (source.includes(originHash(principalOf(wallet)))) throw new Error('EBUSY: the file is open in the profile\'s process')
        mkdirSync(join(target, '..'), { recursive: true })
        copyFileSync(source, target)
      }
    })
    expect(copied).toEqual(['https://site.example#node'])
    expect(open(into, true).entries().map((entry) => entry.id)).toEqual(['https://site.example#node'])
    expect(open(into, true).grants.list().map((record) => record.principal)).toEqual([principalOf(node)])
    expect(existsSync(codesFile(into, principalOf(wallet)))).toBe(false)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('https://site.example#wallet')
  })

  it('leave every integration out, and no file behind, when the files that list them cannot be written', () => {
    install(node, 'IPFS_0_1', { allow: true })
    writeFileSync(join(into, 'integrations'), 'a file where the folder goes')
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(existsSync(codesFile(into, principalOf(node)))).toBe(false)
    expect(messages).toHaveLength(1)
  })

  it('never throw, whatever the profile holds', () => {
    mkdirSync(join(from, 'integrations', 'installed.json'), { recursive: true })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(copyPrivateIntegrations(join(root, 'nowhere'), into, { log })).toEqual([])
  })

  it('do not follow a link in place of a code grants file', () => {
    install(node, 'IPFS_0_1', { allow: true, withCodes: false })
    const target = join(root, 'elsewhere.json')
    writeFileSync(target, JSON.stringify({ version: 1, principal: principalOf(node), grants: [ROW] }))
    mkdirSync(join(from, 'grants', originHash(principalOf(node))), { recursive: true })
    symlinkSync(target, codesFile(from, principalOf(node)))
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#node'])
    expect(existsSync(codesFile(into, principalOf(node)))).toBe(false)
  })

  it('carry on from a private session\'s own copies, so a window opened from one has them too', () => {
    install(node, 'IPFS_0_1', { allow: true })
    copyPrivateIntegrations(from, into, { log })
    const second = join(root, 'second')
    mkdirSync(second)
    expect(copyPrivateIntegrations(into, second, { log })).toEqual(['https://site.example#node'])
    expect(readFileSync(codesFile(second, principalOf(node)), 'utf8')).toBe(readFileSync(codesFile(from, principalOf(node)), 'utf8'))
  })

  it('leave the profile as it was', () => {
    install(node, 'IPFS_0_1', { allow: true })
    const files = (): string[] => readdirSync(from, { recursive: true }).map(String).sort()
    const before = files()
    copyPrivateIntegrations(from, into, { log })
    expect(files()).toEqual(before)
  })

  it('carry the bundle of the site an integration runs from, without a download left half done', () => {
    install(node, 'IPFS_0_1', { allow: true })
    holdBundle(node)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#node'])
    const copied = bundleFolder(into, ORIGIN)
    expect(readFileSync(join(copied, 'assets', 'std', 'module.json'), 'utf8')).toBe('{"v":1}')
    expect(existsSync(join(copied, 'pin.json'))).toBe(true)
    expect(existsSync(join(copied, 'staging'))).toBe(false)
  })

  it('copy no bundle for an integration that runs from its declaration alone, nor for one that stays behind', () => {
    install(node, 'IPFS_0_1', { allow: true })
    install(wallet, 'BTC_0_1', { origin: 'https://other.example' })
    holdBundle(wallet, 'https://other.example')
    copyPrivateIntegrations(from, into, { log })
    expect(existsSync(join(into, 'integrations', 'bundles'))).toBe(false)
  })

  it('leave out an integration whose bundle cannot be copied, and its code grants with it, and still carry the others', () => {
    install(node, 'IPFS_0_1', { allow: true })
    install(wallet, 'BTC_0_1', { allow: true, origin: 'https://other.example' })
    holdBundle(wallet, 'https://other.example')
    const copied = copyPrivateIntegrations(from, into, {
      log,
      copyFolder: () => { throw new Error('EBUSY: the file is open in the profile\'s process') }
    })
    expect(copied).toEqual(['https://site.example#node'])
    expect(existsSync(bundleFolder(into, 'https://other.example'))).toBe(false)
    expect(existsSync(codesFile(into, principalOf(wallet, 'https://other.example')))).toBe(false)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('https://other.example#wallet')
  })

  it('leave out an integration whose record names a bundle the profile does not hold', () => {
    install(node, 'IPFS_0_1', { allow: true })
    rmSync(holdBundle(node), { recursive: true, force: true })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(messages).toHaveLength(1)
  })

  it('do not follow a link inside a bundle', () => {
    install(node, 'IPFS_0_1', { allow: true })
    const folder = holdBundle(node)
    const secret = join(root, 'secret.txt')
    writeFileSync(secret, 'secret')
    symlinkSync(secret, join(folder, 'assets', 'link.txt'))
    copyPrivateIntegrations(from, into, { log })
    expect(existsSync(join(bundleFolder(into, ORIGIN), 'assets', 'link.txt'))).toBe(false)
    expect(existsSync(join(bundleFolder(into, ORIGIN), 'assets', 'std', 'module.json'))).toBe(true)
  })
})

describe('an integration loaded from a folder, in a private session', () => {
  const FOLDER = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
  const FOLDER_ROW = `${FOLDER}#node`

  it('is carried with its record, its code grants and the files it was pinned from once the person allowed it, as an installed one is', () => {
    install(node, 'IPFS_0_1', { allow: true, origin: FOLDER })
    const pinned = holdBundle(node, FOLDER)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([FOLDER_ROW])
    const session = open(into, true)
    expect(session.entries().map((entry) => entry.id)).toEqual([FOLDER_ROW])
    expect(session.grants.get(principalOf(node, FOLDER))?.bundleHash).toBe(`sha256:${'a'.repeat(64)}`)
    expect(codeGrantStorageFor(into, true).read(principalOf(node, FOLDER))).toEqual([ROW])
    expect(readFileSync(join(bundleFolder(into, FOLDER), 'assets', 'std', 'module.json'), 'utf8')).toBe('{"v":1}')
    expect(existsSync(join(bundleFolder(into, FOLDER), 'staging'))).toBe(false)
    expect(existsSync(pinned)).toBe(true)
    expect(messages).toEqual([])
  })

  it('is left out, with its grants and its files, while the person has not allowed it or has taken the switch back', () => {
    install(node, 'IPFS_0_1', { origin: FOLDER })
    holdBundle(node, FOLDER)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(existsSync(join(into, 'integrations', 'bundles'))).toBe(false)
    expect(existsSync(codesFile(into, principalOf(node, FOLDER)))).toBe(false)

    expect(open(from).setPrivateWindows(FOLDER_ROW, true).ok).toBe(true)
    expect(open(from).setPrivateWindows(FOLDER_ROW, false).ok).toBe(true)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(open(into, true).entries()).toEqual([])
    expect(existsSync(join(into, 'integrations', 'bundles'))).toBe(false)
  })

  it('is carried beside an installed one without either borrowing the other\'s answer', () => {
    install(node, 'IPFS_0_1', { allow: true, origin: FOLDER })
    install(wallet, 'BTC_0_1', { origin: FOLDER })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([FOLDER_ROW])
    expect(open(into, true).entries().map((entry) => entry.id)).toEqual([FOLDER_ROW])
  })

  it('is written nowhere in the profile by the copy', () => {
    install(node, 'IPFS_0_1', { allow: true, origin: FOLDER })
    holdBundle(node, FOLDER)
    const files = (): string[] => readdirSync(from, { recursive: true }).map(String).sort()
    const before = files()
    copyPrivateIntegrations(from, into, { log })
    expect(files()).toEqual(before)
  })
})

describe('the revocation list a private session starts with', () => {
  const listAt = (issued: number, ...hashes: string[]): RevocationList => ({ issued, entries: hashes.map((value) => ({ kind: 'hash', value, reason: 'It sent addresses away.' })) })
  const startedOn = (bundled: RevocationList): IntegrationsService => createIntegrationsService({ userData: into, privateSession: true, log, revocations: revocationsInForce(into, bundled, log) })

  it('is the one the profile fetched, copied beside the integrations, and turns off a row the profile has not yet turned off', () => {
    install(node, 'IPFS_0_1', { allow: true })
    writeCachedRevocations(from, listAt(20, declarationHashOf(node)))
    expect(copyPrivateIntegrations(from, into, { log })).toEqual(['https://site.example#node'])
    expect(readCachedRevocations(into)?.issued).toBe(20)
    const session = startedOn(listAt(10))
    expect(session.entries().map((entry) => entry.state)).toEqual(['off'])
  })

  it('is the build\'s when that is newer than the copy', () => {
    install(node, 'IPFS_0_1', { allow: true })
    writeCachedRevocations(from, listAt(20))
    copyPrivateIntegrations(from, into, { log })
    const session = startedOn(listAt(30, declarationHashOf(node)))
    expect(session.revocations().issued).toBe(30)
    expect(session.entries().map((entry) => entry.state)).toEqual(['off'])
  })

  it('is copied when no integration is, and is not made up when the profile has none', () => {
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(existsSync(join(into, 'integrations', 'revocations.json'))).toBe(false)
    writeCachedRevocations(from, listAt(20))
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(readCachedRevocations(into)?.issued).toBe(20)
  })

  it('does not keep a private window from opening when it cannot be copied, and says so', () => {
    install(node, 'IPFS_0_1', { allow: true })
    writeCachedRevocations(from, listAt(20))
    const copied = copyPrivateIntegrations(from, into, {
      log,
      copyFile: (source, target) => {
        if (target.endsWith('revocations.json')) throw new Error('EBUSY')
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(source, target)
      }
    })
    expect(copied).toEqual(['https://site.example#node'])
    expect(messages.some((message) => message.includes('revocation list could not be copied'))).toBe(true)
    expect(existsSync(join(into, 'integrations', 'revocations.json'))).toBe(false)
  })
})

describe('the package names a private session starts with', () => {
  const names = join('integrations', 'package-names.json')
  const NAMES = JSON.stringify({ version: 1, packages: [{ origin: ORIGIN, name: 'com.example.site', title: 'Site' }] })
  const keep = (): void => {
    mkdirSync(join(from, 'integrations'), { recursive: true })
    writeFileSync(join(from, names), NAMES)
  }

  it('are the profile\'s, copied beside the integrations, so the session shows a package under the name it was added under', () => {
    install(node, 'IPFS_0_1', { allow: true })
    keep()
    copyPrivateIntegrations(from, into, { log })
    expect(readFileSync(join(into, names), 'utf8')).toBe(NAMES)
    expect(createPackageNames({ userData: into, writable: false, log }).of(ORIGIN)?.name).toBe('com.example.site')
  })

  it('are copied when no integration is, and are not made up when the profile has none', () => {
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(existsSync(join(into, names))).toBe(false)
    keep()
    copyPrivateIntegrations(from, into, { log })
    expect(existsSync(join(into, names))).toBe(true)
  })

  it('do not keep a private window from opening when they cannot be copied, and the session then names a package by its site', () => {
    install(node, 'IPFS_0_1', { allow: true })
    keep()
    const copied = copyPrivateIntegrations(from, into, {
      log,
      copyFile: (source, target) => {
        if (target.endsWith('package-names.json')) throw new Error('EBUSY')
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(source, target)
      }
    })
    expect(copied).toEqual(['https://site.example#node'])
    expect(messages.some((message) => message.includes('names of packages could not be copied'))).toBe(true)
    expect(existsSync(join(into, names))).toBe(false)
  })
})

describe('the groups a private session hands to their built-in', () => {
  const BTC = builtIn('btc', 'crypto', 'BTC_0_1')
  const WALLET_REF = { id: `${ORIGIN}#wallet`, key: 'BTC_0_1' }
  const installedFile = (folder: string): string => join(folder, 'integrations', 'installed.json')
  const handBackOf = (folder: string): unknown => existsSync(installedFile(folder)) ? (JSON.parse(readFileSync(installedFile(folder), 'utf8')) as { handBack?: unknown }).handBack : undefined

  /** A profile with the built-in wallet and an installed one, which `activate` leaves active, idle or off. */
  function profileWith (activate: 'wallet' | 'none' | 'off', options: { allow?: boolean } = {}): void {
    install(wallet, 'BTC_0_1', { ...options, builtIns: [BTC] })
    const service = open(from)
    service.seedBuiltIns([BTC])
    if (activate === 'wallet') expect(service.change((entries) => replaceActive(entries, WALLET_REF)).ok).toBe(true)
    else expect(service.change((entries) => setState(entries, { id: 'builtin:btc', key: 'BTC_0_1' }, 'idle')).ok).toBe(true)
    if (activate === 'off') expect(service.change((entries) => setState(entries, WALLET_REF, 'off')).ok).toBe(true)
  }

  /** The rows a private session in `folder` runs, once the built-in choices are there as the launch copies them with the preferences. */
  const builtInStates = (folder: string): string[] => {
    mkdirSync(join(folder, 'integrations'), { recursive: true })
    copyFileSync(join(from, 'integrations', 'builtins.json'), join(folder, 'integrations', 'builtins.json'))
    const session = open(folder, true)
    session.seedBuiltIns([BTC])
    return session.entries().map((entry) => `${entry.id}:${entry.state}`)
  }

  it('names the group whose active installed row stays behind, so the built-in stands in there', () => {
    profileWith('wallet')
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(handBackOf(into)).toEqual([{ type: 'crypto', key: 'BTC_0_1' }])
    expect(builtInStates(into)).toEqual(['builtin:btc:on'])
  })

  it('names no group the person left with nothing active, and the private session leaves it so', () => {
    profileWith('none')
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(handBackOf(into)).toBeUndefined()
    expect(builtInStates(into)).toEqual(['builtin:btc:idle'])
  })

  it('names no group whose active row was switched off', () => {
    profileWith('off', { allow: true })
    copyPrivateIntegrations(from, into, { log })
    expect(handBackOf(into)).toBeUndefined()
    expect(builtInStates(into)).toEqual(['builtin:btc:idle'])
  })

  it('names no group whose active row is carried over, and runs that row', () => {
    profileWith('wallet', { allow: true })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([`${ORIGIN}#wallet`])
    expect(handBackOf(into)).toBeUndefined()
    expect(builtInStates(into)).toEqual([`${ORIGIN}#wallet:on`, 'builtin:btc:idle'])
  })

  it('names the group of an active row whose code grants could not be copied', () => {
    profileWith('wallet', { allow: true })
    const copied = copyPrivateIntegrations(from, into, { log, copyFile: () => { throw new Error('EBUSY') } })
    expect(copied).toEqual([])
    expect(handBackOf(into)).toEqual([{ type: 'crypto', key: 'BTC_0_1' }])
    expect(builtInStates(into)).toEqual(['builtin:btc:on'])
  })

  it('names the group of an active row whose bundle could not be copied', () => {
    profileWith('wallet', { allow: true })
    holdBundle(wallet)
    const copied = copyPrivateIntegrations(from, into, { log, copyFolder: () => { throw new Error('EBUSY') } })
    expect(copied).toEqual([])
    expect(handBackOf(into)).toEqual([{ type: 'crypto', key: 'BTC_0_1' }])
    expect(builtInStates(into)).toEqual(['builtin:btc:on'])
  })

  it('names only the groups of the rows left out, whatever the others do', () => {
    profileWith('wallet')
    install(cryptoDeclaration('other', ['XMR_0_1']), 'XMR_0_1', { allow: true })
    copyPrivateIntegrations(from, into, { log })
    expect(handBackOf(into)).toEqual([{ type: 'crypto', key: 'BTC_0_1' }])
  })

  it('names the scheme of a link-scheme app the person chose, so the private session asks each time', () => {
    const service = open(from)
    service.seedBuiltIns([askEachTimeRow('magnet')])
    expect(service.change((entries) => chooseHandler(entries, { scheme: 'magnet', origin: ORIGIN, name: 'torrent.example', now: 1 })).ok).toBe(true)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(handBackOf(into)).toEqual([{ type: 'link-scheme', key: 'magnet' }])
    mkdirSync(join(into, 'integrations'), { recursive: true })
    copyFileSync(join(from, 'integrations', 'builtins.json'), join(into, 'integrations', 'builtins.json'))
    const session = open(into, true)
    session.seedBuiltIns([askEachTimeRow('magnet')])
    expect(session.entries().map((entry) => `${entry.name}:${entry.state}`)).toEqual(['Ask each time:on'])
  })

  it('carries the groups on to a private session\'s own copies, so a window opened from one has them too', () => {
    profileWith('wallet')
    copyPrivateIntegrations(from, into, { log })
    const second = join(root, 'second')
    mkdirSync(second)
    copyPrivateIntegrations(into, second, { log })
    expect(handBackOf(second)).toEqual([{ type: 'crypto', key: 'BTC_0_1' }])
    expect(builtInStates(second)).toEqual(['builtin:btc:on'])
  })
})

describe('the dashboard a private session starts with', () => {
  const NEWTAB = builtIn('newtab', 'dashboard', 'dashboard')
  const dashboard: Integration = { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }
  const LIST = { code: 'INTEGRATION_LIST_0_1', group: 'read', grantedAt: 5, askedAtInstall: false }
  const DASH = { id: `${ORIGIN}#home`, key: 'dashboard' }
  const installedFile = (folder: string): string => join(folder, 'integrations', 'installed.json')
  const handBackOf = (folder: string): unknown => existsSync(installedFile(folder)) ? (JSON.parse(readFileSync(installedFile(folder), 'utf8')) as { handBack?: unknown }).handBack : undefined

  /** A profile with the built-in new tab and an installed dashboard that is allowed in private windows, in use or not. */
  function profileWith (inUse: boolean, site: readonly (typeof LIST)[] | undefined): void {
    install(dashboard, 'dashboard', { allow: true, withCodes: false, builtIns: [NEWTAB] })
    if (inUse) expect(open(from).change((entries) => replaceActive(entries, DASH)).ok).toBe(true)
    if (site !== undefined) nodeCodeGrantStorage(from).write(ORIGIN, site)
  }

  it('carries the dashboard in use when the profile still holds the list grant it was chosen with', () => {
    profileWith(true, [LIST])
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([`${ORIGIN}#home`])
    expect(handBackOf(into)).toBeUndefined()
    expect(open(into, true).entries().map((entry) => `${entry.name}:${entry.state}`)).toEqual(['Home:on'])
  })

  it('leaves out the dashboard in use once the person took the list grant back, so the built-in new tab stands in', () => {
    profileWith(true, undefined)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(handBackOf(into)).toEqual([{ type: 'dashboard', key: 'dashboard' }])
    expect(messages.join('\n')).toContain(`${ORIGIN}#home`)
  })

  it('leaves it out when the site holds other grants but not the list, or the group is another', () => {
    profileWith(true, [{ ...LIST, code: 'ETH_NET_0_1_READONLY' }, { ...LIST, group: 'other' }])
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(handBackOf(into)).toEqual([{ type: 'dashboard', key: 'dashboard' }])
  })

  it('carries a dashboard that is not in use whatever the site holds, since a private window grants it nothing', () => {
    profileWith(false, undefined)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([`${ORIGIN}#home`])
    expect(handBackOf(into)).toBeUndefined()
  })
})

describe('the resolver rows a private session gives the router', () => {
  const resolverKeys = (userData: string, privateSession: boolean): readonly string[] => open(userData, privateSession).entries().filter((entry) => entry.type === 'name-resolution' && !entry.builtIn).map((entry) => entry.key)

  it('are those the person allowed in private windows, because the folder it starts from holds only them', () => {
    const service = open(from)
    for (const [id, key] of [['allowed', '.allowedns'], ['kept-out', '.keptoutns'], ['off', '.offns']] as const) {
      expect(service.install(installed(resolverDeclaration(id, [key]), key)).ok).toBe(true)
      service.grants.put(grantFor(resolverDeclaration(id, [key])))
    }
    expect(service.setPrivateWindows(`${ORIGIN}#allowed`, true).ok).toBe(true)
    expect(service.setPrivateWindows(`${ORIGIN}#off`, true).ok).toBe(true)
    expect(service.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === `${ORIGIN}#off` ? { ...entry, state: 'off' as const } : entry) })).ok).toBe(true)

    expect(copyPrivateIntegrations(from, into, { log })).toEqual([`${ORIGIN}#allowed`])
    expect(resolverKeys(into, true)).toEqual(['.allowedns'])
    expect([...resolverKeys(from, false)].sort()).toEqual(['.allowedns', '.keptoutns', '.offns'])
  })
})

describe('the Accounts a private session leaves out', () => {
  const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
  const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [descriptor] }
  const leftOutOf = (folder: string): readonly string[] => open(folder, true).leftOutAccounts().map((entry) => entry.id)

  it('are listed in the copy, so the private window can say they are not available there, and nothing else is carried', () => {
    install(ledger, 'account', { allow: false })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(leftOutOf(into)).toEqual([`${ORIGIN}#ledger`])
    expect(open(into, true).entries()).toEqual([])
  })

  it('name no Account that is carried, none that is off, and none in a normal session', () => {
    install(ledger, 'account', { allow: true })
    copyPrivateIntegrations(from, into, { log })
    expect(leftOutOf(into)).toEqual([])
    const second = join(root, 'second')
    mkdirSync(second, { recursive: true })
    install({ ...ledger, id: 'spare', name: 'Spare' }, 'account', { allow: false, state: 'off' })
    copyPrivateIntegrations(from, second, { log })
    expect(leftOutOf(second)).toEqual([])
    expect(open(from).leftOutAccounts()).toEqual([])
  })

  it('include a built-in Account the person did not allow there', () => {
    const vault = builtIn('vault', 'account', 'account')
    const kept = open(into, true)
    kept.seedBuiltIns([vault])
    expect(kept.leftOutAccounts().map((entry) => entry.id)).toEqual(['builtin:vault'])
    expect(kept.entries()).toEqual([])
    // A later seeding of other rows, which no longer holds the Account the window left out, does not forget it.
    kept.seedBuiltIns([builtIn('btc', 'crypto', 'BTC_0_1')])
    expect(kept.leftOutAccounts().map((entry) => entry.id)).toEqual(['builtin:vault'])
  })

  it('are listed again by a private window opened from a private window', () => {
    install(ledger, 'account', { allow: false })
    copyPrivateIntegrations(from, into, { log })
    const grandchild = join(root, 'grandchild')
    mkdirSync(grandchild, { recursive: true })
    copyPrivateIntegrations(into, grandchild, { log })
    expect(leftOutOf(grandchild)).toEqual([`${ORIGIN}#ledger`])
  })
})
