import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codeGrantStorageFor, nodeCodeGrantStorage } from '../../../broker/grants/node-code-grant-storage.js'
import { originHash } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { bundleFolder } from '../../integrations/bundle-folder.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import type { RevocationList } from '../../../integrations/revocations.js'
import { readCachedRevocations, revocationsInForce, writeCachedRevocations } from '../../integrations/revocation-store.js'
import { cryptoDeclaration, grantFor, installed, nodeDeclaration } from '../../integrations/tests/support.js'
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
function install (declaration: Integration, key: string, options: { allow?: boolean, state?: 'on' | 'off', origin?: string, withCodes?: boolean } = {}): void {
  const origin = options.origin ?? ORIGIN
  const service = open(from)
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

  it('leave out an integration whose switch was never answered or is off', () => {
    install(node, 'IPFS_0_1')
    install(wallet, 'BTC_0_1', { allow: false })
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    expect(readdirSync(into)).toEqual([])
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
