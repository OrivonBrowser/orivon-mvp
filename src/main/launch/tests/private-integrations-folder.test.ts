// What a private session is given of an integration loaded from a folder: nothing while the person has not allowed it there, and a copy of its rows,
// grants and pinned files once they have, as for an installed integration, with nothing written to the profile.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codeGrantStorageFor, nodeCodeGrantStorage } from '../../../broker/grants/node-code-grant-storage.js'
import { originHash } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { bundleFolder } from '../../integrations/bundle-folder.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { cryptoDeclaration, grantFor, installed, nodeDeclaration } from '../../integrations/tests/support.js'
import { copyPrivateIntegrations } from '../private-integrations.js'

/** The origin of a site that offers an installed integration, beside the folder's. */
const SITE = 'https://site.example'
const ROW = { code: 'ETH_NET_0_1_READONLY', group: 'read', grantedAt: 5, askedAtInstall: true }
const messages: string[] = []
const log = (message: string): void => { messages.push(message) }

let root: string
let from: string
let into: string
beforeEach(() => {
  messages.length = 0
  root = mkdtempSync(join(tmpdir(), 'orivon-private-folder-'))
  from = join(root, 'profile')
  into = join(root, 'private')
  mkdirSync(from, { recursive: true })
  mkdirSync(into, { recursive: true })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log })
/** Every file and folder under `dir` with its size and last change, and every file's text: a copy that rewrote anything of the profile, with the same words or other, shows. */
const snapshot = (dir: string): Record<string, string> => Object.fromEntries(readdirSync(dir, { recursive: true }).map(String).sort().map((name) => {
  const stat = statSync(join(dir, name))
  return [name, stat.isDirectory() ? 'folder' : `${String(stat.size)} ${String(stat.mtimeMs)} ${readFileSync(join(dir, name), 'utf8')}`]
}))
const principalOf = (declaration: Integration, origin: string): string => integrationPrincipal(origin, declaration.id) ?? ''
const codesFile = (folder: string, principal: string): string => join(folder, 'grants', originHash(principal), 'codes.json')

/** Installs `declaration` in the profile at `origin`, with its record and a code grant, and sets its switch when `allow` says. */
function install (declaration: Integration, key: string, origin: string, allow?: boolean): void {
  const service = open(from)
  expect(service.install(installed(declaration, key, origin)).ok).toBe(true)
  if (allow !== undefined) service.setPrivateWindows(`${origin}#${declaration.id}`, allow)
  service.grants.put(grantFor(declaration, origin))
  nodeCodeGrantStorage(from).write(principalOf(declaration, origin), [ROW])
}

/** Gives the integration's record the bundle hash of its folder, and the folder's bundle some files and a half-done download. */
function holdBundle (declaration: Integration, origin: string): string {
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

describe('an integration loaded from a folder, in a private session', () => {
  const FOLDER = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
  const FOLDER_ROW = `${FOLDER}#node`

  it('is carried with its record, its code grants and the files it was pinned from once the person allowed it, as an installed one is', () => {
    install(node, 'IPFS_0_1', FOLDER, true)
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
    install(node, 'IPFS_0_1', FOLDER)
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

  it('is carried beside a site\'s installed integration without either borrowing the other\'s answer', () => {
    const SITE_ROW = `${SITE}#wallet`
    install(node, 'IPFS_0_1', FOLDER, true)
    install(wallet, 'BTC_0_1', SITE)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([FOLDER_ROW])
    expect(open(into, true).entries().map((entry) => entry.id)).toEqual([FOLDER_ROW])
    expect(existsSync(codesFile(into, principalOf(wallet, SITE)))).toBe(false)

    // The other way about: the site's row allowed and the folder's taken back.
    expect(open(from).setPrivateWindows(SITE_ROW, true).ok).toBe(true)
    expect(open(from).setPrivateWindows(FOLDER_ROW, false).ok).toBe(true)
    const again = join(root, 'private-again')
    mkdirSync(again, { recursive: true })
    expect(copyPrivateIntegrations(from, again, { log })).toEqual([SITE_ROW])
    expect(open(again, true).entries().map((entry) => entry.id)).toEqual([SITE_ROW])
    expect(existsSync(codesFile(again, principalOf(node, FOLDER)))).toBe(false)
  })

  it('is written nowhere in the profile by the copy', () => {
    install(node, 'IPFS_0_1', FOLDER, true)
    holdBundle(node, FOLDER)
    const before = snapshot(from)
    copyPrivateIntegrations(from, into, { log })
    expect(snapshot(from)).toEqual(before)
  })
})
