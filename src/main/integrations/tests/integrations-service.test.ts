import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { add, addWidget, move, moveWidget, remove, removeIntegration, replaceActive, setPrivateWindows, setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { LOOPBACK, ORIGIN, builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, profile } from './support.js'

const failing = vi.hoisted(() => ({ writes: false }))
vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return {
    ...actual,
    writeFileAtomic: (path: string, text: string | Uint8Array, mode?: number): void => {
      if (failing.writes) throw new Error('read-only')
      actual.writeFileAtomic(path, text, mode)
    }
  }
})
afterEach(() => { failing.writes = false })

const quiet = (): void => {}
const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: quiet })
const ids = (entries: readonly IntegrationEntry[]): string[] => entries.map((entry) => `${entry.id}|${entry.key}`)
const order = (service: IntegrationsService, type: Parameters<IntegrationsService['providersFor']>[0], key: string): string[] => service.providersFor(type, key).map((entry) => entry.id)

const IPFS = builtIn('ipfs-node', 'network-node', 'IPFS_0_1')
const HELIOS = builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY')
const ENS = builtIn('ens', 'name-resolution', '.eth')
const WALLET = builtIn('wallet', 'account', 'account')
const BTC = builtIn('btc', 'crypto', 'BTC_0_1')
const DECLARED = nodeDeclaration('mynode', ['IPFS_0_1'])

/** A profile that has been through a start with the shipped built-ins and one installed node. */
function profileWithNode (): { userData: string, service: IntegrationsService } {
  const userData = profile()
  const service = open(userData)
  service.seedBuiltIns([IPFS, HELIOS, ENS])
  expect(service.install(installed(DECLARED, 'IPFS_0_1')).ok).toBe(true)
  return { userData, service }
}

describe('whether the rows were read whole', () => {
  it('is true for a profile that has no file and for one whose file holds, and false when the file cannot be read or a row was left out', () => {
    const { userData } = profileWithNode()
    expect(open(profile()).loadedWholeFor('https://site.example')).toBe(true)
    expect(open(userData).loadedWholeFor('https://site.example')).toBe(true)
    const path = join(userData, 'integrations', 'installed.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { entries: unknown[] }
    writeFileSync(path, JSON.stringify({ ...file, entries: [...file.entries, { id: 'nonsense' }] }))
    expect(open(userData).loadedWholeFor('https://site.example')).toBe(false)
    writeFileSync(path, '{ not json')
    expect(open(userData).loadedWholeFor('https://site.example')).toBe(false)
  })
})

describe('the built-ins', () => {
  it('are seeded in the order they are described, and seeding again changes nothing and tells nobody', () => {
    const service = open(profile())
    let heard = 0
    service.onChange(() => { heard += 1 })
    service.seedBuiltIns([IPFS, HELIOS, ENS])
    expect(ids(service.entries())).toEqual(['builtin:ipfs-node|IPFS_0_1', 'builtin:helios|ETH_NET_0_1_READONLY', 'builtin:ens|.eth'])
    service.seedBuiltIns([IPFS, HELIOS, ENS])
    expect(heard).toBe(1)
  })

  it('keep the person\'s place, state and answer across a restart, and a new one lands below the last row of its key', () => {
    const userData = profile()
    const first = open(userData)
    first.seedBuiltIns([IPFS])
    first.install(installed(DECLARED, 'IPFS_0_1'))
    expect(first.change((entries) => move(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 1)).ok).toBe(true)
    expect(first.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off')).ok).toBe(true)
    expect(first.setPrivateWindows('builtin:ipfs-node', false).ok).toBe(true)

    const second = open(userData)
    second.seedBuiltIns([IPFS, builtIn('other-node', 'network-node', 'IPFS_0_1')])
    expect(order(second, 'network-node', 'IPFS_0_1')).toEqual(['https://site.example#mynode', 'builtin:other-node'])
    const rows = second.entries().filter((entry) => entry.key === 'IPFS_0_1').sort((a, b) => a.order - b.order)
    expect(rows.map((entry) => entry.id)).toEqual([`https://site.example#mynode`, 'builtin:ipfs-node', 'builtin:other-node'])
    expect(rows[1]).toMatchObject({ state: 'off', privateWindows: false })
  })

  it('stay above an installed row after a restart when the install was the first change ever made', () => {
    const { userData } = profileWithNode()
    const restarted = open(userData)
    restarted.seedBuiltIns([IPFS, HELIOS, ENS])
    expect(restarted.entries().filter((entry) => entry.key === 'IPFS_0_1').sort((a, b) => a.order - b.order).map((entry) => entry.id)).toEqual(['builtin:ipfs-node', 'https://site.example#mynode'])
  })

  it('are refreshed from the description at each start, keeping what the person chose', () => {
    const userData = profile()
    const first = open(userData)
    first.seedBuiltIns([ENS])
    first.change((entries) => setState(entries, { id: 'builtin:ens', key: '.eth' }, 'off'))
    const second = open(userData)
    second.seedBuiltIns([builtIn('ens', 'name-resolution', '.eth', { name: 'Ethereum names', provides: ['NAMES_0_1'] })])
    expect(second.entries()[0]).toMatchObject({ name: 'Ethereum names', provides: ['NAMES_0_1'], state: 'off' })
  })

  it('remember the choice of a built-in this build did not describe this time, for when it returns', () => {
    const userData = profile()
    const first = open(userData)
    first.seedBuiltIns([IPFS, ENS])
    first.change((entries) => setState(entries, { id: 'builtin:ens', key: '.eth' }, 'off'))
    const second = open(userData)
    second.seedBuiltIns([IPFS])
    second.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off'))
    const third = open(userData)
    third.seedBuiltIns([IPFS, ENS])
    expect(third.entries().map((entry) => entry.state)).toEqual(['off', 'off'])
  })

  it('are left out of a row that is not a valid description, and the rest are seeded', () => {
    const service = open(profile())
    service.seedBuiltIns([builtIn('Bad Name', 'network-node', 'IPFS_0_1'), IPFS])
    expect(ids(service.entries())).toEqual(['builtin:ipfs-node|IPFS_0_1'])
  })
})

describe('a built-in survives every removal path', () => {
  const REF = { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }

  it('the registry\'s remove, the whole-integration remove and the service\'s uninstall refuse it', () => {
    const { service } = profileWithNode()
    expect(service.change((entries) => remove(entries, REF))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.change((entries) => removeIntegration(entries, REF.id))).toEqual({ ok: false, reason: 'built-in' })
    expect(service.uninstall(REF.id)).toEqual({ ok: false, reason: 'built-in' })
    expect(service.entries().some((entry) => entry.id === REF.id)).toBe(true)
  })

  it('an edit written by hand that drops the row is refused whatever it is called', () => {
    const { service } = profileWithNode()
    const before = service.entries()
    const result = service.change((entries): RegistryEdit => ({ ok: true, entries: entries.filter((entry) => entry.id !== REF.id) }))
    expect(result).toEqual({ ok: false, reason: 'built-in' })
    expect(service.entries()).toBe(before)
  })

  it('uninstalling a site\'s integration leaves every built-in where it was', () => {
    const { service } = profileWithNode()
    expect(service.uninstall('https://site.example#mynode').ok).toBe(true)
    expect(ids(service.entries())).toEqual(['builtin:ipfs-node|IPFS_0_1', 'builtin:helios|ETH_NET_0_1_READONLY', 'builtin:ens|.eth'])
  })

  it('a built-in turned off stays, off, across a restart', () => {
    const { userData, service } = profileWithNode()
    expect(service.change((entries) => setState(entries, REF, 'off')).ok).toBe(true)
    const restarted = open(userData)
    restarted.seedBuiltIns([IPFS, HELIOS, ENS])
    expect(restarted.entries().find((entry) => entry.id === REF.id)?.state).toBe('off')
  })

  it('a row of the file cannot name a built-in as an installed one to have it removed', () => {
    const userData = profile()
    const first = open(userData)
    first.seedBuiltIns([IPFS])
    first.install(installed(DECLARED, 'IPFS_0_1'))
    const path = join(userData, 'integrations', 'installed.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { entries: Array<Record<string, unknown>> }
    writeFileSync(path, JSON.stringify({ ...file, entries: file.entries.map((row) => ({ ...row, id: 'builtin:ipfs-node' })) }))
    const restarted = open(userData)
    restarted.seedBuiltIns([IPFS])
    expect(restarted.entries().map((entry) => entry.id)).toEqual(['builtin:ipfs-node'])
  })
})

describe('installing and uninstalling', () => {
  it('keeps the row across a restart and tells the listeners once', () => {
    const userData = profile()
    const service = open(userData)
    let heard = 0
    service.onChange(() => { heard += 1 })
    const result = service.install(installed(DECLARED, 'IPFS_0_1'))
    expect(result.ok).toBe(true)
    expect(heard).toBe(1)
    expect(ids(open(userData).entries())).toEqual(['https://site.example#mynode|IPFS_0_1'])
  })

  it('refuses what the registry refuses, with its reason, and changes nothing', () => {
    const { service } = profileWithNode()
    const before = service.entries()
    expect(service.install(installed(DECLARED, 'IPFS_0_1'))).toEqual({ ok: false, reason: 'duplicate' })
    expect(service.install(installed(DECLARED, 'SWARM_0_1'))).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(service.entries()).toBe(before)
  })

  it('removes every row of an installed integration, forgets its record, and keeps the record of the others', () => {
    const { userData, service } = profileWithNode()
    const other = cryptoDeclaration('monero')
    service.install(installed(other, 'XMR_0_1'))
    service.grants.put(grantFor(DECLARED))
    service.grants.put(grantFor(other))
    expect(service.uninstall('https://site.example#mynode').ok).toBe(true)
    expect(service.grants.list().map((record) => record.declarationId)).toEqual(['monero'])
    expect(ids(open(userData).entries())).toEqual(['https://site.example#monero|XMR_0_1'])
    expect(open(userData).grants.list().map((record) => record.declarationId)).toEqual(['monero'])
  })

  it('refuses to uninstall what is not installed', () => {
    expect(open(profile()).uninstall('https://site.example#ghost')).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('holds a row offered from a loopback origin until the browser quits, and writes nothing for it', () => {
    const userData = profile()
    const service = open(userData)
    expect(service.install(installed(DECLARED, 'IPFS_0_1', LOOPBACK)).ok).toBe(true)
    service.grants.put(grantFor(DECLARED, LOOPBACK))
    expect(service.entries()).toHaveLength(1)
    expect(open(userData).entries()).toEqual([])
    expect(open(userData).grants.list()).toEqual([])
  })

  it('keeps the other rows of a group in the person\'s order when a session-only row sits among them', () => {
    const userData = profile()
    const service = open(userData)
    service.seedBuiltIns([IPFS])
    service.install(installed(nodeDeclaration('local', ['IPFS_0_1']), 'IPFS_0_1', LOOPBACK))
    service.install(installed(DECLARED, 'IPFS_0_1'))
    const restarted = open(userData)
    restarted.seedBuiltIns([IPFS])
    expect(order(restarted, 'network-node', 'IPFS_0_1')).toEqual(['builtin:ipfs-node', 'https://site.example#mynode'])
  })
})

describe('the changes a person makes', () => {
  it('are kept across a restart, and a replacement answers the row that was active', () => {
    const userData = profile()
    const service = open(userData)
    service.seedBuiltIns([BTC])
    service.install(installed(cryptoDeclaration('mine', ['BTC_0_1']), 'BTC_0_1'))
    expect(service.providersFor('crypto', 'BTC_0_1').map((entry) => entry.id)).toEqual(['builtin:btc'])
    const result = service.change((entries) => replaceActive(entries, { id: 'https://site.example#mine', key: 'BTC_0_1' }))
    expect(result.ok && result.replaced?.id).toBe('builtin:btc')
    expect(service.providersFor('crypto', 'BTC_0_1').map((entry) => entry.id)).toEqual(['https://site.example#mine'])
    const restarted = open(userData)
    restarted.seedBuiltIns([BTC])
    expect(restarted.providersFor('crypto', 'BTC_0_1').map((entry) => entry.id)).toEqual(['https://site.example#mine'])
  })

  it('refuse with the registry\'s reason and leave the registry alone', () => {
    const service = open(profile())
    service.seedBuiltIns([IPFS])
    const before = service.entries()
    expect(service.change((entries) => move(entries, { id: 'builtin:ghost', key: 'x' }, 0))).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(service.entries()).toBe(before)
  })

  it('are not kept when the disk refuses them, and the registry stays as it was', () => {
    const service = open(profile())
    service.seedBuiltIns([IPFS, HELIOS])
    const before = service.entries()
    failing.writes = true
    expect(service.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off'))).toEqual({ ok: false, reason: 'not-saved' })
    expect(service.entries()).toBe(before)
  })

  it('are not made while a file of the registry is there and cannot be read, and the registry stays as it was', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'builtins.json'), JSON.stringify({ version: 2, entries: [] }))
    const service = open(userData)
    service.seedBuiltIns([IPFS, HELIOS])
    const before = service.entries()
    expect(service.blockedFiles()).toEqual(['builtins.json'])
    expect(service.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off'))).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(service.entries()).toBe(before)
  })

  it('go on when a listener throws', () => {
    const service = open(profile())
    service.onChange(() => { throw new Error('a page closed') })
    let heard = 0
    service.onChange(() => { heard += 1 })
    service.seedBuiltIns([IPFS])
    expect(heard).toBe(1)
    expect(service.entries()).toHaveLength(1)
  })

  it('a listener that has been removed hears nothing more', () => {
    const service = open(profile())
    let heard = 0
    const stop = service.onChange(() => { heard += 1 })
    stop()
    service.seedBuiltIns([IPFS])
    expect(heard).toBe(0)
  })

  it('repairs a file that shows two active rows of an exclusive group or two defaults, as valid edits would have left it', () => {
    const userData = profile()
    const first = open(userData)
    first.install(installed(cryptoDeclaration('a', ['BTC_0_1']), 'BTC_0_1'))
    first.install(installed(cryptoDeclaration('b', ['BTC_0_1']), 'BTC_0_1'))
    const path = join(userData, 'integrations', 'installed.json')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { entries: Array<Record<string, unknown>> }
    writeFileSync(path, JSON.stringify({ ...file, entries: file.entries.map((row) => ({ ...row, state: 'on' })) }))
    expect(open(userData).entries().map((entry) => entry.state)).toEqual(['on', 'idle'])
  })
})

describe('the switch for private windows on an integration loaded from a folder', () => {
  const FOLDER_ORIGIN = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))

  it('switches as an installed integration\'s does, the row staying off in a private window until the person allows it', () => {
    const userData = profile()
    const service = open(userData)
    service.seedBuiltIns([IPFS])
    service.install(installed(DECLARED, 'IPFS_0_1', FOLDER_ORIGIN))
    const privateWindows = (): boolean | undefined => service.entries().find((entry) => entry.id === `${FOLDER_ORIGIN}#mynode`)?.privateWindows
    expect(privateWindows()).toBeUndefined()
    expect(service.setPrivateWindows(`${FOLDER_ORIGIN}#mynode`, true).ok).toBe(true)
    expect(privateWindows()).toBe(true)
    expect(service.setPrivateWindows(`${FOLDER_ORIGIN}#mynode`, false).ok).toBe(true)
    expect(privateWindows()).toBe(false)
  })

  it('is refused inside a private session, which never changes what the profile allows', () => {
    const userData = profile()
    open(userData).install(installed(DECLARED, 'IPFS_0_1', FOLDER_ORIGIN))
    expect(open(userData, true).setPrivateWindows(`${FOLDER_ORIGIN}#mynode`, true)).toEqual({ ok: false, reason: 'private-session' })
  })

  it('still switches an installed integration of a site', () => {
    const service = open(profile())
    service.install(installed(DECLARED, 'IPFS_0_1'))
    expect(service.setPrivateWindows('https://site.example#mynode', true).ok).toBe(true)
  })
})

describe('a private session', () => {
  /** The folder a private session was given: a normal profile with the node installed and the switch on, as the copier leaves it. */
  function copied (switchOn: boolean): string {
    const userData = profile()
    const normal = open(userData)
    normal.seedBuiltIns([IPFS, WALLET, ENS])
    normal.install(installed(DECLARED, 'IPFS_0_1'))
    normal.setPrivateWindows('https://site.example#mynode', switchOn)
    normal.grants.put(grantFor(DECLARED))
    return userData
  }

  it('runs the built-ins the person lets run there and the installed integrations in its folder', () => {
    const session = open(copied(true), true)
    session.seedBuiltIns([IPFS, WALLET, ENS])
    expect(ids(session.entries()).sort()).toEqual(['builtin:ens|.eth', 'builtin:ipfs-node|IPFS_0_1', 'https://site.example#mynode|IPFS_0_1'])
    expect(session.grants.list()).toHaveLength(1)
  })

  it('runs a built-in Account only when its switch is on, and a built-in with its switch off not at all', () => {
    const userData = copied(true)
    const normal = open(userData)
    normal.seedBuiltIns([IPFS, WALLET, ENS])
    normal.setPrivateWindows('builtin:wallet', true)
    normal.setPrivateWindows('builtin:ens', false)
    const session = open(userData, true)
    session.seedBuiltIns([IPFS, WALLET, ENS])
    expect(ids(session.entries()).sort()).toEqual(['builtin:ipfs-node|IPFS_0_1', 'builtin:wallet|account', 'https://site.example#mynode|IPFS_0_1'])
  })

  it('runs no integration its switch has not let in, even one that is in its folder', () => {
    const session = open(copied(false), true)
    session.seedBuiltIns([IPFS])
    expect(ids(session.entries())).toEqual(['builtin:ipfs-node|IPFS_0_1'])
  })

  /** The folder as the copier leaves it for a person whose installed wallet was active: the installed file names the group. */
  function walletActive (): string {
    const userData = profile()
    const normal = open(userData)
    normal.seedBuiltIns([BTC])
    normal.install(installed(cryptoDeclaration('wallet', ['BTC_0_1']), 'BTC_0_1'))
    normal.change((entries) => replaceActive(entries, { id: 'https://site.example#wallet', key: 'BTC_0_1' }))
    return userData
  }
  function nameGroup (userData: string, groups: unknown): void {
    const path = join(userData, 'integrations', 'installed.json')
    writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), handBack: groups }))
  }

  it('hands an exclusive group back to the built-in that sat idle beside its active row when that row is not let in', () => {
    const userData = walletActive()
    nameGroup(userData, [{ type: 'crypto', key: 'BTC_0_1' }])
    const session = open(userData, true)
    session.seedBuiltIns([BTC])
    expect(order(session, 'crypto', 'BTC_0_1')).toEqual(['builtin:btc'])
    open(userData).setPrivateWindows('https://site.example#wallet', true)
    const allowed = open(userData, true)
    allowed.seedBuiltIns([BTC])
    expect(order(allowed, 'crypto', 'BTC_0_1')).toEqual(['https://site.example#wallet'])
  })

  it('hands nothing back from a file that names no group, which is what an older copy is', () => {
    const session = open(walletActive(), true)
    session.seedBuiltIns([BTC])
    expect(order(session, 'crypto', 'BTC_0_1')).toEqual([])
    expect(session.entries().map((entry) => entry.state)).toEqual(['idle'])
  })

  it('reads a list that is not one, or names a group that cannot be handed back, as naming none', () => {
    for (const groups of ['crypto', [{ type: 'network-node', key: 'BTC_0_1' }], [{ type: 'crypto' }]]) {
      const userData = walletActive()
      nameGroup(userData, groups)
      const session = open(userData, true)
      session.seedBuiltIns([BTC])
      expect(order(session, 'crypto', 'BTC_0_1')).toEqual([])
    }
  })

  it('leaves an exclusive group with nothing active when the built-in beside it is off', () => {
    const userData = profile()
    const normal = open(userData)
    normal.seedBuiltIns([BTC])
    normal.install(installed(cryptoDeclaration('wallet', ['BTC_0_1']), 'BTC_0_1'))
    normal.change((entries) => replaceActive(entries, { id: 'https://site.example#wallet', key: 'BTC_0_1' }))
    normal.change((entries) => setState(entries, { id: 'builtin:btc', key: 'BTC_0_1' }, 'off'))
    nameGroup(userData, [{ type: 'crypto', key: 'BTC_0_1' }])
    const session = open(userData, true)
    session.seedBuiltIns([BTC])
    expect(order(session, 'crypto', 'BTC_0_1')).toEqual([])
  })

  it('writes nothing, whatever is changed in it', () => {
    const userData = copied(true)
    const files = (): string => readdirSync(join(userData, 'integrations')).sort().map((name) => `${name}:${readFileSync(join(userData, 'integrations', name), 'utf8')}`).join('\n')
    const before = files()
    const session = open(userData, true)
    session.seedBuiltIns([IPFS, ENS])
    expect(session.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off')).ok).toBe(true)
    expect(session.change((entries) => move(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 1)).ok).toBe(true)
    session.grants.put(grantFor(cryptoDeclaration('monero')))
    expect(files()).toBe(before)
  })

  it('writes not even a folder in a profile that holds no integration', () => {
    const userData = profile()
    const session = open(userData, true)
    session.seedBuiltIns([IPFS])
    session.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off'))
    expect(existsSync(join(userData, 'integrations'))).toBe(false)
  })

  it('keeps a change in memory, for the rest of the session', () => {
    const session = open(copied(true), true)
    session.seedBuiltIns([IPFS])
    session.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off'))
    expect(session.entries().find((entry) => entry.id === 'builtin:ipfs-node')?.state).toBe('off')
    expect(session.providersFor('network-node', 'IPFS_0_1').map((entry) => entry.id)).toEqual(['https://site.example#mynode'])
  })

  it('refuses installs, removals and the switch, and a hand-written edit that adds or drops a row or touches the switch', () => {
    const session = open(copied(true), true)
    session.seedBuiltIns([IPFS])
    const before = session.entries()
    expect(session.install(installed(cryptoDeclaration('monero'), 'XMR_0_1'))).toEqual({ ok: false, reason: 'private-session' })
    expect(session.uninstall('https://site.example#mynode')).toEqual({ ok: false, reason: 'private-session' })
    expect(session.setPrivateWindows('https://site.example#mynode', false)).toEqual({ ok: false, reason: 'private-session' })
    expect(session.change((entries) => add(entries, installed(cryptoDeclaration('monero'), 'XMR_0_1')))).toEqual({ ok: false, reason: 'private-session' })
    expect(session.change((entries) => removeIntegration(entries, 'https://site.example#mynode'))).toEqual({ ok: false, reason: 'private-session' })
    expect(session.change((entries) => setPrivateWindows(entries, 'https://site.example#mynode', false))).toEqual({ ok: false, reason: 'private-session' })
    expect(session.entries()).toBe(before)
    expect(session.privateSession).toBe(true)
  })
})

describe('an integration that waits for the person to accept its publisher', () => {
  it('reads as off, in every group and to every listener, whatever the person left it as, and is back as they left it once they accept', () => {
    const { service } = profileWithNode()
    const principal = integrationPrincipal(ORIGIN, DECLARED.id) as string
    expect(order(service, 'network-node', 'IPFS_0_1')).toEqual(['builtin:ipfs-node', `${ORIGIN}#mynode`])
    let heard = 0
    service.onChange(() => { heard += 1 })
    service.grants.put(grantFor(DECLARED, ORIGIN, { stopped: { reason: 'new-publisher', at: 1 } }))
    expect(heard).toBe(1)
    expect(order(service, 'network-node', 'IPFS_0_1')).toEqual(['builtin:ipfs-node'])
    expect(service.entries().find((entry) => entry.principal === principal)?.state).toBe('off')
    service.grants.put(grantFor(DECLARED, ORIGIN))
    expect(heard).toBe(2)
    expect(order(service, 'network-node', 'IPFS_0_1')).toEqual(['builtin:ipfs-node', `${ORIGIN}#mynode`])
  })

  it('keeps the person\'s own state on disk and answers the same rows while no record waits', () => {
    const { userData, service } = profileWithNode()
    const before = service.entries()
    service.grants.put(grantFor(DECLARED, ORIGIN, { stopped: { reason: 'new-publisher', at: 1 } }))
    expect(JSON.stringify(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8'))).not.toContain('"state":"off"')
    service.grants.put(grantFor(DECLARED, ORIGIN))
    expect(service.entries()).toEqual(before)
  })

  it('does not announce a record that changed for another reason', () => {
    const { service } = profileWithNode()
    service.grants.put(grantFor(DECLARED, ORIGIN))
    let heard = 0
    service.onChange(() => { heard += 1 })
    service.grants.put(grantFor(DECLARED, ORIGIN, { grantedAt: 77 }))
    expect(heard).toBe(0)
  })
})

describe('an edit that leaves the rows as they were', () => {
  const mine = { id: `${ORIGIN}#mynode`, key: 'IPFS_0_1' }

  it('tells nobody, whether it is made as it is or as a change that finds nothing to do', () => {
    const { service } = profileWithNode()
    let heard = 0
    service.onChange(() => { heard += 1 })
    const state = service.entries().find((entry) => entry.id === mine.id)?.state as 'on' | 'idle'
    expect(service.change((rows) => ({ ok: true, entries: rows })).ok).toBe(true)
    expect(service.change((rows) => setState(rows, mine, state)).ok).toBe(true)
    expect(heard).toBe(0)
    expect(service.change((rows) => setState(rows, mine, 'off')).ok).toBe(true)
    expect(heard).toBe(1)
  })

  it('is told from the rows it edits: a row that waits for its publisher reads off, and is on in the rows', () => {
    const { service } = profileWithNode()
    expect(service.change((rows) => setState(rows, mine, 'on')).ok).toBe(true)
    service.grants.put(grantFor(DECLARED, ORIGIN, { stopped: { reason: 'new-publisher', at: 1 } }))
    expect(service.entries().find((entry) => entry.id === mine.id)?.state).toBe('off')
    expect(service.wouldChange((rows) => setState(rows, mine, 'on'))).toEqual({ ok: true, changes: false })
    expect(service.wouldChange((rows) => setState(rows, mine, 'off'))).toEqual({ ok: true, changes: true })
    expect(service.wouldChange((rows) => setState(rows, { id: 'nobody', key: 'IPFS_0_1' }, 'on'))).toMatchObject({ ok: false })
  })
})

describe('a protocol whose sockets its declaration declares', () => {
  const closed = { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], entry: 'host.html' } as const
  const reaching = { ...closed, capabilities: { net: { https: { connect: ['a.example:443'] } } } } as const
  const record = (declaration: typeof closed | typeof reaching) => grantFor(declaration, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: true }] })

  it('says what the row reaches by what it declares, so a claim of its scheme can name it', () => {
    const service = open(profile())
    expect(service.install(installed(closed, 'pages')).ok).toBe(true)
    const row = (): IntegrationEntry => service.entries().find((entry) => entry.type === 'protocol') as IntegrationEntry
    service.grants.put(record(closed))
    expect(service.reachOf(row())).toBe('none')
    expect(service.uninstall(row().id).ok).toBe(true)
    expect(service.install(installed(reaching, 'pages')).ok).toBe(true)
    service.grants.put(record(reaching))
    expect(service.reachOf(row())).toBe('net')
  })

  it('does not announce a change of the record that moves no row', () => {
    const service = open(profile())
    expect(service.install(installed(reaching, 'pages')).ok).toBe(true)
    service.grants.put(record(reaching))
    let heard = 0
    service.onChange(() => { heard += 1 })
    service.grants.put({ ...record(reaching), grantedAt: 77 })
    expect(heard).toBe(0)
  })
})

describe('the order of the widgets', () => {
  const widget = (id: string) => ({ id, name: id, entry: `${id}.html` })
  const widgetIds = (service: IntegrationsService): string[] => service.entries().filter((entry) => entry.widget !== undefined).map((entry) => entry.id)

  it('is kept across a restart', () => {
    const userData = profile()
    const service = open(userData)
    service.seedBuiltIns([IPFS])
    for (const [at, id] of ['clock', 'weather', 'news'].entries()) expect(service.change((entries) => addWidget(entries, { origin: ORIGIN, widget: widget(id), installedAt: at + 1 })).ok).toBe(true)
    expect(service.change((entries) => moveWidget(entries, `${ORIGIN}#widget:clock`, `${ORIGIN}#widget:news`)).ok).toBe(true)
    const wanted = [`${ORIGIN}#widget:weather`, `${ORIGIN}#widget:news`, `${ORIGIN}#widget:clock`]
    expect(widgetIds(service)).toEqual(wanted)
    expect(widgetIds(open(userData))).toEqual(wanted)
  })
})
