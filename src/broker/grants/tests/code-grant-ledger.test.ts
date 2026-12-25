import { describe, expect, it } from 'vitest'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../code-grant-storage.js'
import { integrationPrincipal } from '../../policy/principal.js'

const SITE = 'https://bisq.eth'
const OTHER = 'https://other.eth'
const THIRD = 'https://third.eth'
const SCORE = 'WEB3_SCORE_0_1'
const BTC = 'BTC_0_1'
const INTEGRATION = integrationPrincipal(SITE, 'bisq-wallet') ?? ''
const EXTENSION = `chrome-extension://${'a'.repeat(32)}`

function memoryStorage (): CodeGrantStorage & { readonly files: Map<string, readonly PersistedCodeGrant[]> } {
  const files = new Map<string, readonly PersistedCodeGrant[]>()
  return {
    files,
    read: (principal) => files.get(principal),
    write: (principal, grants) => { files.set(principal, grants) },
    delete: (principal) => { files.delete(principal) },
    listPrincipals: () => [...files.keys()]
  }
}

function ledgerWith (storage?: CodeGrantStorage, now = 1000): CodeGrantLedger {
  return new CodeGrantLedger({ ...(storage === undefined ? {} : { storage }), now: () => now })
}

describe('CodeGrantLedger dropPrincipal', () => {
  it('ends the visit-only rows and Not now answers of an integration and keeps its remembered rows', () => {
    const ledger = ledgerWith()
    ledger.grant(INTEGRATION, BTC, ['read'], { duration: 'this-time' })
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.declineFor(INTEGRATION, 'NAMES_0_1')
    ledger.dropPrincipal(INTEGRATION)
    expect(ledger.granted(INTEGRATION).map((row) => row.code)).toEqual([SCORE])
    expect(ledger.isDeclined(INTEGRATION, 'NAMES_0_1')).toBe(false)
  })

  it('does nothing for an internal principal or a string that names nobody', () => {
    const ledger = ledgerWith()
    expect(() => { ledger.dropPrincipal('internal:browser'); ledger.dropPrincipal('nobody') }).not.toThrow()
  })

  it('leaves an integration alone when only its site is dropped', () => {
    const ledger = ledgerWith()
    ledger.grant(INTEGRATION, BTC, ['read'], { duration: 'this-time' })
    ledger.dropOrigin(SITE)
    expect(ledger.has(INTEGRATION, BTC, 'read')).toBe(true)
  })
})

describe('CodeGrantLedger grants', () => {
  it('holds one row per code and group, keyed by principal', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read', 'verdict'], { duration: 'remembered' })
    expect(ledger.granted(SITE).map((row) => [row.code, row.group])).toEqual([[SCORE, 'read'], [SCORE, 'verdict']])
    expect(ledger.has(SITE, SCORE, 'read')).toBe(true)
    expect(ledger.has(SITE, SCORE, 'sign')).toBe(false)
  })

  it('keeps a group of one code apart from the same group of another, and one principal from another', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(ledger.has(SITE, BTC, 'read')).toBe(false)
    expect(ledger.has(OTHER, SCORE, 'read')).toBe(false)
    expect(ledger.granted(OTHER)).toEqual([])
  })

  it('never lets a site hold what its integration was given, nor the other way', () => {
    const ledger = ledgerWith()
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    expect(ledger.has(SITE, SCORE, 'read')).toBe(false)
    ledger.grant(SITE, BTC, ['read'], { duration: 'remembered' })
    expect(ledger.has(INTEGRATION, BTC, 'read')).toBe(false)
  })

  it('records when, how long, whether it was asked at install, and what the source was', () => {
    const ledger = ledgerWith(undefined, 4242)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'this-time', askedAtInstall: true, givenUnder: 'checked' })
    expect(ledger.granted(SITE)).toEqual([{
      principal: SITE, code: SCORE, group: 'read', grantedAt: 4242, duration: 'this-time', askedAtInstall: true, givenUnder: 'checked'
    }])
  })

  it('does not downgrade a remembered row when the same group is answered Only this time', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'this-time' })
    expect(ledger.granted(SITE)[0]?.duration).toBe('remembered')
  })

  it('refuses a code or group that is not well formed, and says invalid', () => {
    const ledger = ledgerWith()
    expect(() => ledger.grant(SITE, 'btc', ['read'], { duration: 'remembered' })).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(() => ledger.grant(SITE, SCORE, ['__proto__'], { duration: 'remembered' })).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(ledger.granted(SITE)).toEqual([])
  })

  it('refuses a string that is not a principal, and stores nothing for an internal one', () => {
    const ledger = ledgerWith()
    expect(() => ledger.grant('not a principal', SCORE, ['read'], { duration: 'remembered' })).toThrow(expect.objectContaining({ code: 'invalid' }))
    ledger.grant('internal:wallet', SCORE, ['read'], { duration: 'remembered' })
    expect(ledger.granted('internal:wallet')).toEqual([])
    expect(ledger.has('internal:wallet', SCORE, 'read')).toBe(false)
  })

  it('caps the rows one principal can hold, with limit', () => {
    const ledger = ledgerWith()
    const groups = Array.from({ length: 64 }, (_, index) => `g${String(index)}`)
    for (let code = 0; code < 8; code += 1) ledger.grant(SITE, `CODE${String(code)}_0_1`, groups, { duration: 'remembered' })
    expect(() => ledger.grant(SITE, 'CODE9_0_1', ['one'], { duration: 'remembered' })).toThrow(expect.objectContaining({ code: 'limit' }))
  })

  it('returns rows nobody can mutate in place', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    const row = ledger.granted(SITE)[0] as { duration: string }
    expect(() => { row.duration = 'this-time' }).toThrow()
    expect(ledger.granted(SITE)[0]?.duration).toBe('remembered')
  })
})

describe('CodeGrantLedger taking back', () => {
  it('revoke removes one group and says whether anything went', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read', 'verdict'], { duration: 'remembered' })
    expect(ledger.revoke(SITE, SCORE, 'read')).toBe(true)
    expect(ledger.revoke(SITE, SCORE, 'read')).toBe(false)
    expect(ledger.has(SITE, SCORE, 'verdict')).toBe(true)
  })

  it('revokeCode removes every group of that code and nothing of another', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read', 'verdict'], { duration: 'remembered' })
    ledger.grant(SITE, BTC, ['read'], { duration: 'remembered' })
    expect(ledger.revokeCode(SITE, SCORE)).toBe(2)
    expect(ledger.granted(SITE).map((row) => row.code)).toEqual([BTC])
  })

  it('tells onChange which principal changed, once per change that did something', () => {
    const ledger = ledgerWith()
    const seen: string[] = []
    const off = ledger.onChange((principal) => { seen.push(principal) })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.revoke(SITE, SCORE, 'nothing')
    ledger.revoke(SITE, SCORE, 'read')
    off()
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(seen).toEqual([SITE, SITE])
  })
})

describe('CodeGrantLedger Not now and Only this time', () => {
  it('remembers a Not now for the code until the site closes, and a grant ends it', () => {
    const ledger = ledgerWith()
    ledger.declineFor(SITE, SCORE)
    expect(ledger.isDeclined(SITE, SCORE)).toBe(true)
    expect(ledger.isDeclined(SITE, BTC)).toBe(false)
    expect(ledger.isDeclined(OTHER, SCORE)).toBe(false)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(ledger.isDeclined(SITE, SCORE)).toBe(false)
  })

  it('dropOrigin ends an Only this time row and a Not now, and keeps a remembered row', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, BTC, ['read'], { duration: 'this-time' })
    ledger.declineFor(SITE, 'NAMES_0_1')
    ledger.dropOrigin(SITE)
    expect(ledger.granted(SITE).map((row) => row.code)).toEqual([SCORE])
    expect(ledger.isDeclined(SITE, 'NAMES_0_1')).toBe(false)
  })

  it('dropOrigin of a site leaves its integration and every other site alone', () => {
    const ledger = ledgerWith()
    ledger.grant(INTEGRATION, BTC, ['read'], { duration: 'this-time' })
    ledger.declineFor(INTEGRATION, SCORE)
    ledger.grant(OTHER, BTC, ['read'], { duration: 'this-time' })
    ledger.dropOrigin(SITE)
    expect(ledger.has(INTEGRATION, BTC, 'read')).toBe(true)
    expect(ledger.isDeclined(INTEGRATION, SCORE)).toBe(true)
    expect(ledger.has(OTHER, BTC, 'read')).toBe(true)
  })

  it('dropOrigin announces a change only when a row actually went', () => {
    const ledger = ledgerWith()
    const seen: string[] = []
    ledger.onChange((principal) => { seen.push(principal) })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.dropOrigin(SITE)
    expect(seen).toEqual([SITE])
    ledger.grant(SITE, BTC, ['read'], { duration: 'this-time' })
    ledger.dropOrigin(SITE)
    expect(seen).toEqual([SITE, SITE, SITE])
  })

  it('keeps an Only this time row out of storage', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, BTC, ['read'], { duration: 'this-time' })
    expect(storage.files.size).toBe(0)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(storage.files.get(SITE)?.map((row) => row.code)).toEqual([SCORE])
  })
})

describe('CodeGrantLedger a group switched off', () => {
  it('is declined for one group of one code of one principal, until a grant of that group or the end of the visit', () => {
    const ledger = ledgerWith()
    ledger.declineGroup(SITE, BTC, 'broadcast')
    expect(ledger.isGroupDeclined(SITE, BTC, 'broadcast')).toBe(true)
    expect(ledger.isGroupDeclined(SITE, BTC, 'read')).toBe(false)
    expect(ledger.isGroupDeclined(SITE, SCORE, 'broadcast')).toBe(false)
    expect(ledger.isGroupDeclined(OTHER, BTC, 'broadcast')).toBe(false)
    expect(ledger.isDeclined(SITE, BTC)).toBe(false)
    ledger.grant(SITE, BTC, ['read'], { duration: 'remembered' })
    expect(ledger.isGroupDeclined(SITE, BTC, 'broadcast')).toBe(true)
    ledger.grant(SITE, BTC, ['broadcast'], { duration: 'this-time' })
    expect(ledger.isGroupDeclined(SITE, BTC, 'broadcast')).toBe(false)
  })

  it('ends with the visit, like a Not now, and is forgotten with the principal', () => {
    const ledger = ledgerWith()
    ledger.declineGroup(SITE, BTC, 'broadcast')
    ledger.dropOrigin(SITE)
    expect(ledger.isGroupDeclined(SITE, BTC, 'broadcast')).toBe(false)
    ledger.declineGroup(SITE, BTC, 'broadcast')
    ledger.forgetPrincipal(SITE)
    expect(ledger.isGroupDeclined(SITE, BTC, 'broadcast')).toBe(false)
  })

  it('is kept in memory only, and held by nobody who holds no grants', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.declineGroup(SITE, BTC, 'broadcast')
    expect(storage.files.size).toBe(0)
    ledger.declineGroup('internal:shell', BTC, 'broadcast')
    expect(ledger.isGroupDeclined('internal:shell', BTC, 'broadcast')).toBe(false)
  })

  it('does not mistake a code for a group of another: a code and a group are told apart', () => {
    const ledger = ledgerWith()
    ledger.declineGroup(SITE, 'AB_0_1', 'c')
    expect(ledger.isGroupDeclined(SITE, 'AB_0_1', 'c')).toBe(true)
    expect(ledger.isGroupDeclined(SITE, 'ABC_0_1', '')).toBe(false)
    expect(ledger.isDeclined(SITE, 'AB_0_1')).toBe(false)
  })
})

describe('CodeGrantLedger Not now for the whole visit', () => {
  it('holds a visit-wide Not now for one principal until its visit ends', () => {
    const ledger = ledgerWith()
    expect(ledger.isVisitDeclined(SITE)).toBe(false)
    ledger.declineVisit(SITE)
    expect(ledger.isVisitDeclined(SITE)).toBe(true)
    expect(ledger.isVisitDeclined(OTHER)).toBe(false)
    expect(ledger.isVisitDeclined(INTEGRATION)).toBe(false)
    ledger.dropOrigin(SITE)
    expect(ledger.isVisitDeclined(SITE)).toBe(false)
  })

  it('ends for an integration with dropPrincipal, and not with its site', () => {
    const ledger = ledgerWith()
    ledger.declineVisit(INTEGRATION)
    ledger.dropOrigin(SITE)
    expect(ledger.isVisitDeclined(INTEGRATION)).toBe(true)
    ledger.dropPrincipal(INTEGRATION)
    expect(ledger.isVisitDeclined(INTEGRATION)).toBe(false)
  })

  it('does not outlive forgetting the principal, and is never held for an internal principal or a string that names nobody', () => {
    const ledger = ledgerWith()
    ledger.declineVisit(SITE)
    ledger.forgetOrigin(SITE)
    expect(ledger.isVisitDeclined(SITE)).toBe(false)
    ledger.declineVisit('internal:browser')
    ledger.declineVisit('nobody')
    expect(ledger.isVisitDeclined('internal:browser')).toBe(false)
    expect(ledger.isVisitDeclined('nobody')).toBe(false)
  })

  it('is never written to disk and tells no listener', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    const seen: string[] = []
    ledger.onChange((principal) => { seen.push(principal) })
    ledger.declineVisit(SITE)
    expect(seen).toEqual([])
    expect(storage.files.size).toBe(0)
  })
})

describe('CodeGrantLedger forgetting', () => {
  it('forgetOrigin removes every row of the site, in memory and on disk, and not its integration', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, BTC, ['read'], { duration: 'this-time' })
    ledger.declineFor(SITE, 'NAMES_0_1')
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.forgetOrigin(SITE)
    expect(ledger.granted(SITE)).toEqual([])
    expect(ledger.isDeclined(SITE, 'NAMES_0_1')).toBe(false)
    expect(storage.files.has(SITE)).toBe(false)
    expect(ledger.has(INTEGRATION, SCORE, 'read')).toBe(true)
    expect(storage.files.has(INTEGRATION)).toBe(true)
  })

  it('forgetOrigin is a no-op for an origin that is not a site principal', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.forgetOrigin(INTEGRATION)
    ledger.forgetOrigin('internal:browser')
    expect(ledger.has(INTEGRATION, SCORE, 'read')).toBe(true)
  })

  it('forgetAllSites removes the rows of every site, remembered or not, stored or not, and no integration and no extension, in memory and on disk', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(OTHER, BTC, ['read'], { duration: 'this-time' })
    ledger.declineFor(OTHER, 'NAMES_0_1')
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(EXTENSION, SCORE, ['read'], { duration: 'remembered' })
    const fresh = ledgerWith(storage)
    fresh.grant(THIRD, SCORE, ['read'], { duration: 'remembered' })
    fresh.grant(OTHER, BTC, ['read'], { duration: 'this-time' })
    fresh.declineFor(OTHER, 'NAMES_0_1')
    fresh.declineVisit('https://fourth.eth')
    fresh.forgetAllSites()
    expect(fresh.isVisitDeclined('https://fourth.eth')).toBe(false)
    expect(fresh.granted(SITE)).toEqual([])
    expect(fresh.granted(OTHER)).toEqual([])
    expect(fresh.granted(THIRD)).toEqual([])
    expect(fresh.isDeclined(OTHER, 'NAMES_0_1')).toBe(false)
    expect([...storage.files.keys()].sort()).toEqual([EXTENSION, INTEGRATION].sort())
    expect(fresh.has(INTEGRATION, SCORE, 'read')).toBe(true)
    expect(fresh.has(EXTENSION, SCORE, 'read')).toBe(true)
    expect(ledgerWith(storage).holdsAny(SITE)).toBe(false)
  })

  it('forgetAllSites still drops memory and says internal when the stored sites cannot be listed', () => {
    const storage = memoryStorage()
    const refusing = { ...storage, listPrincipals: () => { throw new Error('EACCES') } }
    const ledger = ledgerWith(refusing)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'this-time' })
    expect(() => { ledger.forgetAllSites() }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.granted(SITE)).toEqual([])
  })

  it('forgetAllSites tells the listeners of each site that held rows, and leaves an integration alone', () => {
    const ledger = ledgerWith(memoryStorage())
    const told: string[] = []
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(OTHER, BTC, ['read'], { duration: 'remembered' })
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.onChange((principal) => { told.push(principal) })
    ledger.forgetAllSites()
    expect(told.sort()).toEqual([OTHER, SITE].sort())
  })

  it('forgetAllSites tries every site when the disk refuses one, then says internal, and keeps the one it could not delete', () => {
    const storage = memoryStorage()
    const refusing = { ...storage, delete: (principal: string) => { if (principal === SITE) throw new Error('EACCES'); storage.delete(principal) } }
    const ledger = ledgerWith(refusing)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(OTHER, SCORE, ['read'], { duration: 'remembered' })
    expect(() => { ledger.forgetAllSites() }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.has(SITE, SCORE, 'read')).toBe(true)
    expect(ledger.has(OTHER, SCORE, 'read')).toBe(false)
    expect(storage.files.has(OTHER)).toBe(false)
  })

  it('forgetPrincipal removes an integration and leaves its site', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.forgetPrincipal(INTEGRATION)
    expect(ledger.granted(INTEGRATION)).toEqual([])
    expect(storage.files.has(INTEGRATION)).toBe(false)
    expect(ledger.has(SITE, SCORE, 'read')).toBe(true)
  })

  it('holders lists the sites that hold exactly the code, stored ones included, and never an integration', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, 'ETH_NET_0_1', ['read'], { duration: 'remembered' })
    expect(ledgerWith(storage).holders(SCORE)).toEqual([SITE])
    expect(ledgerWith(storage).holders('NOSTR_0_1')).toEqual([])
  })

  it('forgetCode takes the code from every principal, stored ones included, and keeps other codes', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(SITE, 'ETH_NET_0_1', ['read'], { duration: 'remembered' })
    const fresh = ledgerWith(storage)
    expect([...fresh.forgetCode(SCORE)].sort()).toEqual([INTEGRATION, SITE].sort())
    expect(fresh.has(INTEGRATION, SCORE, 'read')).toBe(false)
    expect(fresh.has(SITE, SCORE, 'read')).toBe(false)
    expect(fresh.has(SITE, 'ETH_NET_0_1', 'read')).toBe(true)
    expect(ledgerWith(storage).has(SITE, SCORE, 'read')).toBe(false)
  })

  it('forgetCode takes the profiles and the lower minors a definition serves, and never a higher minor, another definer or another name', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    const defined = 'FOO_1_2@x.eth'
    const stays = ['FOO_1_3@x.eth', 'FOO_1_2@y.eth', 'FOO_2_0@x.eth', 'BAR_1_2@x.eth']
    for (const code of [defined, 'FOO_1_2_READ@x.eth', 'FOO_1_0@x.eth', 'FOO_1_1_READ@x.eth', ...stays]) ledger.grant(SITE, code, ['read'], { duration: 'remembered' })
    expect(ledger.forgetCode(defined)).toEqual([SITE])
    expect(ledger.granted(SITE).map((row) => row.code).sort()).toEqual([...stays].sort())
    expect(ledgerWith(storage).granted(SITE).map((row) => row.code).sort()).toEqual([...stays].sort())
  })

  it('forgetCode takes only the same minor at MAJOR 0, where a lower minor is another version', () => {
    const ledger = ledgerWith()
    for (const code of ['FOO_0_2@x.eth', 'FOO_0_2_READ@x.eth', 'FOO_0_1@x.eth']) ledger.grant(SITE, code, ['read'], { duration: 'remembered' })
    ledger.forgetCode('FOO_0_2@x.eth')
    expect(ledger.granted(SITE).map((row) => row.code)).toEqual(['FOO_0_1@x.eth'])
  })

  it('revokeCode stays exact: a profile and a lower minor of the code keep their rows', () => {
    const ledger = ledgerWith()
    for (const code of ['FOO_1_2@x.eth', 'FOO_1_2_READ@x.eth', 'FOO_1_0@x.eth']) ledger.grant(SITE, code, ['read'], { duration: 'remembered' })
    expect(ledger.revokeCode(SITE, 'FOO_1_2@x.eth')).toBe(1)
    expect(ledger.granted(SITE).map((row) => row.code).sort()).toEqual(['FOO_1_0@x.eth', 'FOO_1_2_READ@x.eth'])
  })

  it('holdersOfModule and revokeModule take the profiles of the code with it, and no other minor', () => {
    const ledger = ledgerWith()
    for (const code of ['FOO_1_2_READ@x.eth', 'FOO_1_0@x.eth']) ledger.grant(SITE, code, ['read'], { duration: 'remembered' })
    expect(ledger.holders('FOO_1_2@x.eth')).toEqual([])
    expect(ledger.holdersOfModule('FOO_1_2@x.eth')).toEqual([SITE])
    expect(ledger.revokeModule(SITE, 'FOO_1_2@x.eth')).toBe(1)
    expect(ledger.granted(SITE).map((row) => row.code)).toEqual(['FOO_1_0@x.eth'])
  })

  it('forgetCode tries every principal when the disk refuses one, throws internal after the last, and a retry finishes', () => {
    const storage = memoryStorage()
    let refusing = false
    const flaky: CodeGrantStorage = { ...storage, write: (principal, grants) => { if (refusing && principal === OTHER) throw new Error('EACCES'); storage.write(principal, grants) }, delete: (principal) => { if (refusing && principal === OTHER) throw new Error('EACCES'); storage.delete(principal) } }
    const ledger = ledgerWith(flaky)
    for (const who of [SITE, OTHER, THIRD]) ledger.grant(who, SCORE, ['read'], { duration: 'remembered' })
    refusing = true
    expect(() => ledger.forgetCode(SCORE)).toThrow(expect.objectContaining({ code: 'internal' }))
    expect([SITE, THIRD].map((who) => ledger.has(who, SCORE, 'read'))).toEqual([false, false])
    expect(storage.files.has(OTHER)).toBe(true)
    expect(ledger.has(OTHER, SCORE, 'read')).toBe(true)
    refusing = false
    expect(ledger.forgetCode(SCORE)).toEqual([OTHER])
    expect(storage.files.size).toBe(0)
  })

  it('forgetCode forgets the principals it can and throws internal when the stored ones cannot be listed', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith({ ...storage, listPrincipals: () => { throw new Error('EIO') } })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(() => ledger.forgetCode(SCORE)).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.has(SITE, SCORE, 'read')).toBe(false)
  })

  it('integrationPrincipals lists the integrations with a stored file a fresh ledger has not touched, and throws internal when the stored ones cannot be listed', () => {
    const storage = memoryStorage()
    ledgerWith(storage).grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledgerWith(storage).grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(ledgerWith(storage).integrationPrincipals()).toEqual([INTEGRATION])
    const refusing = ledgerWith({ ...storage, listPrincipals: () => { throw new Error('EIO') } })
    expect(() => refusing.integrationPrincipals()).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('integrationPrincipals keeps an integration whose stored grants cannot be read, so a set-aside still frees it', () => {
    const storage = memoryStorage()
    ledgerWith(storage).grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    const unreadable = ledgerWith({ ...storage, read: () => { throw new Error('EIO') } })
    expect(unreadable.integrationPrincipals()).toEqual([INTEGRATION])
    expect(unreadable.granted(INTEGRATION)).toEqual([])
  })

  it('integrationPrincipals leaves out an integration that holds nothing now and has no file', () => {
    const ledger = ledgerWith(memoryStorage())
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'this-time' })
    ledger.declineFor(INTEGRATION, BTC)
    expect(ledger.integrationPrincipals()).toEqual([INTEGRATION])
    ledger.forgetPrincipal(INTEGRATION)
    expect(ledger.integrationPrincipals()).toEqual([])
  })

  it('leaves everything in memory when the disk refuses the delete, and says internal', () => {
    const storage = { ...memoryStorage(), delete: () => { throw new Error('EACCES') } }
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(() => { ledger.forgetOrigin(SITE) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.has(SITE, SCORE, 'read')).toBe(true)
  })
})

describe('CodeGrantLedger persistence', () => {
  it('restores remembered rows into a fresh ledger over the same storage', () => {
    const storage = memoryStorage()
    ledgerWith(storage, 7).grant(SITE, SCORE, ['read'], { duration: 'remembered', askedAtInstall: true, givenUnder: 'unchecked-http' })
    const restored = ledgerWith(storage, 99)
    expect(restored.granted(SITE)).toEqual([{
      principal: SITE, code: SCORE, group: 'read', grantedAt: 7, duration: 'remembered', askedAtInstall: true, givenUnder: 'unchecked-http'
    }])
  })

  it('keeps a row as it is with the word of what the person confirmed, on disk too, and tells the listeners', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage, 7)
    const told: string[] = []
    ledger.onChange((principal) => { told.push(principal) })
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered', askedAtInstall: true, givenUnder: 'checked' })
    ledger.grant(SITE, BTC, ['read'], { duration: 'this-time' })
    told.length = 0
    expect(ledger.setGivenUnder(SITE, SCORE, 'read', 'unchecked-http')).toBe(true)
    expect(ledger.granted(SITE).find((row) => row.code === SCORE)).toEqual({ principal: SITE, code: SCORE, group: 'read', grantedAt: 7, duration: 'remembered', askedAtInstall: true, givenUnder: 'unchecked-http' })
    expect(storage.files.get(SITE)).toEqual([{ code: SCORE, group: 'read', grantedAt: 7, askedAtInstall: true, givenUnder: 'unchecked-http' }])
    expect(told).toEqual([SITE])
    expect(ledger.setGivenUnder(SITE, BTC, 'read', 'unchecked-http'), 'a row for this time').toBe(true)
    expect(ledger.granted(SITE).find((row) => row.code === BTC)).toMatchObject({ duration: 'this-time', givenUnder: 'unchecked-http' })
  })

  it('confirms nothing for a row that is not there, or a principal that holds none', () => {
    const ledger = ledgerWith(memoryStorage())
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered', givenUnder: 'checked' })
    expect(ledger.setGivenUnder(SITE, SCORE, 'write', 'unchecked-http')).toBe(false)
    expect(ledger.setGivenUnder(OTHER, SCORE, 'read', 'unchecked-http')).toBe(false)
    expect(ledger.setGivenUnder('not a principal', SCORE, 'read', 'unchecked-http')).toBe(false)
    expect(ledger.granted(SITE)[0]?.givenUnder).toBe('checked')
  })

  it('removes the file when the last remembered row goes', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    ledger.revoke(SITE, SCORE, 'read')
    expect(storage.files.has(SITE)).toBe(false)
  })

  it('never persists a loopback or plain-http principal, and still honours it this session', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    for (const origin of ['http://localhost:3000', 'https://localhost', 'https://127.0.0.1', 'http://plain.example']) {
      ledger.grant(origin, SCORE, ['read'], { duration: 'remembered' })
      expect(ledger.has(origin, SCORE, 'read')).toBe(true)
    }
    expect(storage.files.size).toBe(0)
  })

  it('never persists an integration principal whose site is loopback', () => {
    const storage = memoryStorage()
    const ledger = ledgerWith(storage)
    const local = integrationPrincipal('http://localhost:3000', 'dev') ?? ''
    ledger.grant(local, SCORE, ['read'], { duration: 'remembered' })
    expect(storage.files.size).toBe(0)
  })

  it('holds everything in memory when given no storage (a private window)', () => {
    const ledger = ledgerWith()
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(ledger.has(SITE, SCORE, 'read')).toBe(true)
    expect(ledgerWith().has(SITE, SCORE, 'read')).toBe(false)
  })

  it('applies the change in memory and then says internal when the disk refuses the write', () => {
    const storage = { ...memoryStorage(), write: () => { throw new Error('ENOSPC') } }
    const ledger = ledgerWith(storage)
    expect(() => ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.has(SITE, SCORE, 'read')).toBe(true)
  })

  it('writes the file again when a revoke is repeated after the disk refused it, though memory no longer holds the row', () => {
    const storage = memoryStorage()
    let refusing = false
    const flaky: CodeGrantStorage = { ...storage, write: (principal, grants) => { if (refusing) throw new Error('EACCES'); storage.write(principal, grants) } }
    const ledger = ledgerWith(flaky)
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(INTEGRATION, BTC, ['read'], { duration: 'remembered' })
    refusing = true
    expect(() => ledger.revoke(INTEGRATION, SCORE, 'read')).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.has(INTEGRATION, SCORE, 'read')).toBe(false)
    expect(ledgerWith(storage).has(INTEGRATION, SCORE, 'read'), 'the file still holds it').toBe(true)

    refusing = false
    expect(ledger.revoke(INTEGRATION, SCORE, 'read')).toBe(false)

    expect(ledgerWith(storage).has(INTEGRATION, SCORE, 'read')).toBe(false)
    expect(ledgerWith(storage).has(INTEGRATION, BTC, 'read')).toBe(true)
  })

  it('writes the file again when the revoke of a code is repeated after the disk refused it', () => {
    const storage = memoryStorage()
    let refusing = false
    const flaky: CodeGrantStorage = { ...storage, write: (principal, grants) => { if (refusing) throw new Error('EACCES'); storage.write(principal, grants) } }
    const ledger = ledgerWith(flaky)
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    ledger.grant(INTEGRATION, BTC, ['read'], { duration: 'remembered' })
    refusing = true
    expect(() => ledger.revokeCode(INTEGRATION, SCORE)).toThrow(expect.objectContaining({ code: 'internal' }))
    refusing = false
    expect(ledger.revokeCode(INTEGRATION, SCORE)).toBe(0)
    expect(ledgerWith(storage).granted(INTEGRATION).map((row) => row.code)).toEqual([BTC])
  })

  it('does not write a file for a revoke of a row that was never held', () => {
    let writes = 0
    const storage = memoryStorage()
    const ledger = ledgerWith({ ...storage, write: (principal, grants) => { writes += 1; storage.write(principal, grants) } })
    ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    writes = 0
    expect(ledger.revoke(INTEGRATION, BTC, 'read')).toBe(false)
    expect(ledger.revokeCode(INTEGRATION, BTC)).toBe(0)
    expect(writes).toBe(0)
  })

  it('reads a principal from storage once, and a failing read gives an empty set', () => {
    let reads = 0
    const storage = { ...memoryStorage(), read: () => { reads += 1; throw new Error('EIO') } }
    const ledger = ledgerWith(storage)
    expect(ledger.granted(SITE)).toEqual([])
    expect(ledger.granted(SITE)).toEqual([])
    expect(reads).toBe(1)
  })
})

describe('CodeGrantLedger holdsAny', () => {
  it('finds a remembered row that is only on disk, before anything has touched the ledger', () => {
    const storage = memoryStorage()
    storage.files.set(SITE, [{ code: SCORE, group: 'read', grantedAt: 1, askedAtInstall: false }])
    const ledger = ledgerWith(storage)
    expect(ledger.holdsAny(SITE)).toBe(true)
    expect(ledger.holdsAny(OTHER)).toBe(false)
  })

  it('keeps no entry for an origin that holds nothing: it neither reads its file nor lists the disk again', () => {
    const storage = memoryStorage()
    let reads = 0
    let lists = 0
    const counting: CodeGrantStorage = { ...storage, read: (principal) => { reads += 1; return storage.read(principal) }, listPrincipals: () => { lists += 1; return storage.listPrincipals() } }
    const ledger = ledgerWith(counting)
    for (const origin of ['https://a.example', 'https://b.example', 'https://c.example', 'https://a.example']) expect(ledger.holdsAny(origin)).toBe(false)
    expect(reads).toBe(0)
    expect(lists).toBe(1)
  })

  it('counts a this-time row, and stops counting once the last row is revoked', () => {
    const ledger = ledgerWith()
    expect(ledger.holdsAny(SITE)).toBe(false)
    ledger.grant(SITE, BTC, ['read'], { duration: 'this-time' })
    expect(ledger.holdsAny(SITE)).toBe(true)
    ledger.revoke(SITE, BTC, 'read')
    expect(ledger.holdsAny(SITE)).toBe(false)
  })

  it('stops counting a site whose stored file was forgotten, and one whose visit ended with only this-time rows', () => {
    const storage = memoryStorage()
    storage.files.set(SITE, [{ code: SCORE, group: 'read', grantedAt: 1, askedAtInstall: false }])
    const ledger = ledgerWith(storage)
    expect(ledger.holdsAny(SITE)).toBe(true)
    ledger.forgetPrincipal(SITE)
    expect(ledger.holdsAny(SITE)).toBe(false)

    ledger.grant(OTHER, BTC, ['read'], { duration: 'this-time' })
    ledger.dropOrigin(OTHER)
    expect(ledger.holdsAny(OTHER)).toBe(false)
  })

  it('answers false for a string that names nobody and for the internal principal', () => {
    const ledger = ledgerWith()
    expect(ledger.holdsAny('nobody')).toBe(false)
    expect(ledger.holdsAny('internal:browser')).toBe(false)
  })
})

describe('CodeGrantLedger declineWhileUndefined', () => {
  it('is a Not now for one code that is set aside by name, kept apart from the one the person gave', () => {
    const ledger = ledgerWith()
    ledger.declineWhileUndefined(SITE, BTC)
    expect(ledger.isDeclinedWhileUndefined(SITE, BTC)).toBe(true)
    expect(ledger.isDeclined(SITE, BTC), 'the person said nothing to the code: it is not a decline of theirs').toBe(false)
    expect(ledger.isDeclinedWhileUndefined(SITE, SCORE)).toBe(false)
    expect(ledger.isDeclinedWhileUndefined(OTHER, BTC)).toBe(false)
  })

  it('ends with a grant of the code, and with the visit', () => {
    const ledger = ledgerWith()
    ledger.declineWhileUndefined(SITE, BTC)
    ledger.grant(SITE, BTC, ['read'], { duration: 'this-time' })
    expect(ledger.isDeclinedWhileUndefined(SITE, BTC)).toBe(false)
    ledger.declineWhileUndefined(SITE, SCORE)
    ledger.dropOrigin(SITE)
    expect(ledger.isDeclinedWhileUndefined(SITE, SCORE)).toBe(false)
  })

  it('goes with everything held for the principal when it is forgotten', () => {
    const ledger = ledgerWith()
    ledger.declineWhileUndefined(SITE, BTC)
    ledger.forgetPrincipal(SITE)
    expect(ledger.isDeclinedWhileUndefined(SITE, BTC)).toBe(false)
  })

  it('is held for a site, an integration and an extension, and for no internal principal or string that names nobody', () => {
    const ledger = ledgerWith()
    for (const principal of [SITE, INTEGRATION, EXTENSION]) {
      ledger.declineWhileUndefined(principal, BTC)
      expect(ledger.isDeclinedWhileUndefined(principal, BTC)).toBe(true)
    }
    ledger.declineWhileUndefined('internal:shell', BTC)
    ledger.declineWhileUndefined('nobody', BTC)
    expect(ledger.isDeclinedWhileUndefined('internal:shell', BTC)).toBe(false)
    expect(ledger.isDeclinedWhileUndefined('nobody', BTC)).toBe(false)
  })
})
