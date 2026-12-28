// What a private session is given of an Account it leaves out: the pin record and the icon file its list draws beside its name, and nothing of the Account's code or grants.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nodeCodeGrantStorage } from '../../../broker/grants/node-code-grant-storage.js'
import { originHash } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration } from '../../../contracts/index.js'
import { bundleFolder } from '../../integrations/bundle-folder.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { grantFor, installed } from '../../integrations/tests/support.js'
import { copyPrivateIntegrations } from '../private-integrations.js'

const ORIGIN = 'https://site.example'
const OTHER = 'https://other.example'
const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const account = (id: string, icon?: string): AccountIntegration => ({ type: 'account', id, name: id.toUpperCase(), ...(icon === undefined ? {} : { icon }), descriptors: [descriptor] })
const messages: string[] = []
const log = (message: string): void => { messages.push(message) }

let root: string
let from: string
let into: string
beforeEach(() => {
  messages.length = 0
  root = mkdtempSync(join(tmpdir(), 'orivon-private-left-out-'))
  from = join(root, 'profile')
  into = join(root, 'private')
  mkdirSync(from, { recursive: true })
  mkdirSync(into, { recursive: true })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log })
const leftOutOf = (folder: string): readonly string[] => open(folder, true).leftOutAccounts().map((entry) => entry.id)

/** An Account the person did not allow in private windows, with the pinned files of its site: a pin record, a code file, the icon and a half-done download. */
function holdLeftOut (declaration: AccountIntegration, origin: string): string {
  const service = open(from)
  expect(service.install(installed(declaration, 'account', origin)).ok).toBe(true)
  service.setPrivateWindows(`${origin}#${declaration.id}`, false)
  service.grants.put(grantFor(declaration, origin))
  const principal = integrationPrincipal(origin, declaration.id) ?? ''
  nodeCodeGrantStorage(from).write(principal, [{ code: 'ETH_NET_0_1_READONLY', group: 'read', grantedAt: 5, askedAtInstall: true }])
  const folder = bundleFolder(from, origin)
  mkdirSync(join(folder, 'code'), { recursive: true })
  mkdirSync(join(folder, 'staging'), { recursive: true })
  writeFileSync(join(folder, 'pin.json'), '{}')
  writeFileSync(join(folder, 'code', 'mark.png'), 'png')
  writeFileSync(join(folder, 'code', 'account.js'), 'code')
  writeFileSync(join(folder, 'staging', 'half'), 'x')
  return principal
}

describe('what a private session is given of an Account it leaves out', () => {
  it('is the pin record and the icon file the Account names, so its row is drawn with the icon its package carries, and none of its code, grants or other files', () => {
    const principal = holdLeftOut(account('keys', 'mark.png'), ORIGIN)
    expect(copyPrivateIntegrations(from, into, { log })).toEqual([])
    const copied = bundleFolder(into, ORIGIN)
    expect(readdirSync(copied).sort()).toEqual(['code', 'pin.json'])
    expect(readdirSync(join(copied, 'code'))).toEqual(['mark.png'])
    expect(readFileSync(join(copied, 'code', 'mark.png'), 'utf8')).toBe('png')
    expect(existsSync(join(into, 'grants', originHash(principal), 'codes.json'))).toBe(false)
    expect(open(into, true).grants.list()).toEqual([])
    expect(leftOutOf(into)).toEqual([`${ORIGIN}#keys`])
  })

  it('is no file of an Account that names no icon', () => {
    holdLeftOut(account('plain'), ORIGIN)
    copyPrivateIntegrations(from, into, { log })
    expect(existsSync(bundleFolder(into, ORIGIN))).toBe(false)
    expect(leftOutOf(into)).toEqual([`${ORIGIN}#plain`])
  })

  it('leaves the Account listed, with a note that its icon is not drawn, when the files cannot be copied', () => {
    holdLeftOut(account('pictured', 'mark.png'), OTHER)
    copyPrivateIntegrations(from, into, { log, copyFile: () => { throw new Error('EBUSY') } })
    expect(existsSync(bundleFolder(into, OTHER))).toBe(false)
    expect(leftOutOf(into)).toContain(`${OTHER}#pictured`)
    expect(messages.some((message) => message.includes('is drawn without it'))).toBe(true)
  })
})
