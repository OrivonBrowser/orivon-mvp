import { describe, expect, it } from 'vitest'
import { replaceActive, setState } from '../../../integrations/registry-edit.js'
import type { RevocationEntry, RevocationList } from '../../../integrations/revocations.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, installed, nodeDeclaration, profile } from './support.js'

const BAD = nodeDeclaration('bad', ['IPFS_0_1'])
const FINE = nodeDeclaration('fine', ['IPFS_0_1'])
const IPFS = builtIn('ipfs-node', 'network-node', 'IPFS_0_1')
const reason = 'It sent addresses away.'
const byHash = (declaration = BAD): RevocationEntry => ({ kind: 'hash', value: declarationHashOf(declaration), reason })
const issuedAt = (issued: number, ...entries: RevocationEntry[]): RevocationList => ({ issued, entries })
const open = (userData: string, revocations?: RevocationList, privateSession = false): IntegrationsService =>
  createIntegrationsService({ userData, privateSession, log: () => {}, ...(revocations === undefined ? {} : { revocations }) })
const stateOf = (service: IntegrationsService, id: string): string | undefined => service.entries().find((entry) => entry.id === id)?.state
const BAD_ID = `${ORIGIN}#bad`
const FINE_ID = `${ORIGIN}#fine`

function withBoth (userData = profile()): IntegrationsService {
  const service = open(userData)
  service.seedBuiltIns([IPFS])
  service.install(installed(BAD, 'IPFS_0_1'))
  service.install(installed(FINE, 'IPFS_0_1'))
  return service
}

describe('a profile started with a list', () => {
  it('turns off an installed row the list names, with the reason, and leaves the others on', () => {
    const userData = profile()
    withBoth(userData)
    const restarted = open(userData, issuedAt(10, byHash()))
    restarted.seedBuiltIns([IPFS])
    expect(stateOf(restarted, BAD_ID)).toBe('off')
    expect(stateOf(restarted, FINE_ID)).toBe('on')
    expect(stateOf(restarted, 'builtin:ipfs-node')).toBe('on')
    const row = restarted.entries().find((entry) => entry.id === BAD_ID)
    expect(row === undefined ? undefined : restarted.revocationOf(row)).toBe(reason)
  })

  it('never names a built-in, whatever the list holds', () => {
    const service = open(profile(), issuedAt(10, { kind: 'origin', value: ORIGIN, reason }, { kind: 'hash', value: 'aa'.repeat(32), reason }))
    service.seedBuiltIns([IPFS])
    expect(stateOf(service, 'builtin:ipfs-node')).toBe('on')
    expect(service.entries().every((entry) => service.revocationOf(entry) === undefined)).toBe(true)
  })

  it('answers what a subject is named for, and the list in force', () => {
    const list = issuedAt(10, byHash())
    const service = open(profile(), list)
    expect(service.revocations()).toBe(list)
    expect(service.revocationFor({ hashes: [declarationHashOf(BAD)], codes: [] })).toBe(reason)
    expect(service.revocationFor({ hashes: [declarationHashOf(FINE)], codes: [] })).toBeUndefined()
  })
})

describe('a list that arrives while the browser runs', () => {
  it('turns off the rows it names, keeps that across a restart, and tells the listeners once', () => {
    const userData = profile()
    const service = withBoth(userData)
    let heard = 0
    service.onChange(() => { heard += 1 })
    expect(service.setRevocations(issuedAt(10, byHash()))).toBe(true)
    expect(heard).toBe(1)
    expect(stateOf(service, BAD_ID)).toBe('off')
    const restarted = open(userData)
    restarted.seedBuiltIns([IPFS])
    expect(stateOf(restarted, BAD_ID)).toBe('off')
    expect(stateOf(restarted, FINE_ID)).toBe('on')
  })

  it('names a whole site by its origin', () => {
    const service = withBoth()
    service.install(installed(nodeDeclaration('far', ['IPFS_0_1']), 'IPFS_0_1', OTHER_ORIGIN))
    service.setRevocations(issuedAt(10, { kind: 'origin', value: ORIGIN, reason }))
    expect([BAD_ID, FINE_ID, `${OTHER_ORIGIN}#far`].map((id) => stateOf(service, id))).toEqual(['off', 'off', 'on'])
  })

  it('takes only a list issued after the one in force', () => {
    const service = open(profile(), issuedAt(10))
    service.seedBuiltIns([IPFS])
    service.install(installed(BAD, 'IPFS_0_1'))
    expect(service.setRevocations(issuedAt(10, byHash()))).toBe(false)
    expect(service.setRevocations(issuedAt(9, byHash()))).toBe(false)
    expect(stateOf(service, BAD_ID)).toBe('on')
    expect(service.setRevocations(issuedAt(11, byHash()))).toBe(true)
    expect(stateOf(service, BAD_ID)).toBe('off')
  })

  it('does not go back to an older list, so an older list cannot lift a revocation', () => {
    const service = withBoth()
    service.setRevocations(issuedAt(10, byHash()))
    expect(service.setRevocations(issuedAt(5))).toBe(false)
    expect(service.revocationOf(service.entries().find((entry) => entry.id === BAD_ID) ?? ({} as never))).toBe(reason)
  })
})

describe('a row Orivon turned off', () => {
  it('cannot be switched on, made the active one, or installed again', () => {
    const service = withBoth()
    service.setRevocations(issuedAt(10, byHash()))
    expect(service.change((entries) => setState(entries, { id: BAD_ID, key: 'IPFS_0_1' }, 'on'))).toEqual({ ok: false, reason: 'not-switchable' })
    expect(service.change((entries) => replaceActive(entries, { id: BAD_ID, key: 'IPFS_0_1' }))).toEqual({ ok: false, reason: 'not-switchable' })
    expect(service.uninstall(BAD_ID).ok).toBe(true)
    expect(service.install(installed(BAD, 'IPFS_0_1'))).toEqual({ ok: false, reason: 'not-switchable' })
    expect(service.entries().some((entry) => entry.id === BAD_ID)).toBe(false)
  })

  it('can still be removed, and switching another row changes nothing about it', () => {
    const service = withBoth()
    service.setRevocations(issuedAt(10, byHash()))
    expect(service.change((entries) => setState(entries, { id: FINE_ID, key: 'IPFS_0_1' }, 'off')).ok).toBe(true)
    expect(stateOf(service, BAD_ID)).toBe('off')
    expect(service.uninstall(BAD_ID).ok).toBe(true)
  })

  it('can be switched on again once a newer list no longer names it', () => {
    const service = withBoth()
    service.setRevocations(issuedAt(10, byHash()))
    service.setRevocations(issuedAt(20))
    expect(stateOf(service, BAD_ID)).toBe('off')
    expect(service.change((entries) => setState(entries, { id: BAD_ID, key: 'IPFS_0_1' }, 'on')).ok).toBe(true)
    expect(service.entries().some((entry) => service.revocationOf(entry) !== undefined)).toBe(false)
  })
})

describe('a private session', () => {
  it('applies the list it was given to the copies, and a later list in memory, writing nothing', () => {
    const userData = profile()
    const normal = withBoth(userData)
    normal.setPrivateWindows(BAD_ID, true)
    normal.setPrivateWindows(FINE_ID, true)
    const privateService = open(userData, issuedAt(10, byHash()), true)
    expect(stateOf(privateService, BAD_ID)).toBe('off')
    expect(stateOf(privateService, FINE_ID)).toBe('on')
    expect(privateService.setRevocations(issuedAt(11, { kind: 'origin', value: ORIGIN, reason }))).toBe(true)
    expect(stateOf(privateService, FINE_ID)).toBe('off')
    const again = open(userData)
    expect(stateOf(again, FINE_ID)).toBe('on')
  })
})
