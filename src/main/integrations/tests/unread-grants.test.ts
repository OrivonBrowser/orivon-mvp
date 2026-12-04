import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { add } from '../../../integrations/registry-edit.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { holdsEgress } from '../egress-grant.js'
import { GrantStore, GrantStoreError } from '../grant-store.js'
import { createIntegrationsService } from '../integrations-service.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, grantFor, installed, nodeDeclaration, profile } from './support.js'

const quiet = (): void => {}
const pathOf = (userData: string): string => join(userData, 'integrations', 'grants.json')
const textOf = (userData: string): string => readFileSync(pathOf(userData), 'utf8')
const writeGrants = (userData: string, text: string): void => {
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(pathOf(userData), text)
}
const principalsOf = (userData: string): string[] => (JSON.parse(textOf(userData)) as { grants: Array<{ principal: string }> }).grants.map((record) => record.principal)

/** A record a newer build or a hand edit could have left: spaced, numbered and escaped as JSON.stringify never writes it. */
const FUTURE = `integration:${ORIGIN}#future`
const UNREAD = `{ "principal": "${FUTURE}",  "origin": "${ORIGIN}", "declarationId": "future", "type": "teleport", "bundleHash": "sha256:feed", "n": 1.0, "big": 12345678901234567890, "2": 1, "1": 2, "s": "\\u00e9" }`
const SECOND = `{"principal":"integration:${ORIGIN}#second","origin":"${ORIGIN}","declarationId":"second","type":"teleport"}`
const LAST = `{"principal":"integration:${OTHER_ORIGIN}#last","origin":"${OTHER_ORIGIN}","declarationId":"last","type":"teleport"}`

const monero = grantFor(cryptoDeclaration('monero'))
const sol = grantFor(cryptoDeclaration('sol'))
const eth = grantFor(cryptoDeclaration('eth'))

/** A profile whose grants.json holds `grants` in order, with each text of `unread` put at its index in the file as it ends up. */
function profileWith (grants: readonly IntegrationGrant[], ...unread: Array<readonly [number, string]>): string {
  const userData = profile()
  const store = new GrantStore(userData, { writable: true, log: quiet })
  for (const grant of grants) store.put(grant)
  const texts = (JSON.parse(textOf(userData)) as { grants: unknown[] }).grants.map((record) => JSON.stringify(record))
  for (const [index, text] of unread) texts.splice(index, 0, text)
  writeGrants(userData, `{"version":1,"grants":[${texts.join(',\n  ')}]}`)
  return userData
}

const openStore = (userData: string): GrantStore => new GrantStore(userData, { writable: true, log: quiet })

describe('a grant record this build cannot read', () => {
  it('is in the file byte for byte after a readable record is changed and saved', () => {
    const userData = profileWith([monero, sol], [1, UNREAD])
    const store = openStore(userData)
    expect(store.list().map((grant) => grant.principal)).toEqual([monero.principal, sol.principal])
    store.put({ ...monero, grantedAt: 99 })
    expect(textOf(userData)).toContain(UNREAD)
    expect(principalsOf(userData)).toEqual([monero.principal, FUTURE, sol.principal])
    expect(openStore(userData).get(monero.principal)?.grantedAt).toBe(99)
  })

  it('survives a record added, several kept in one write, and one forgotten, each in its place', () => {
    const userData = profileWith([monero, sol], [1, UNREAD])
    const store = openStore(userData)
    store.put(eth)
    expect(principalsOf(userData)).toEqual([monero.principal, FUTURE, sol.principal, eth.principal])
    store.putAll([{ ...monero, grantedAt: 5 }, { ...eth, grantedAt: 6 }])
    expect(textOf(userData)).toContain(UNREAD)
    expect(store.delete(sol.principal)).toBe(true)
    expect(principalsOf(userData)).toEqual([monero.principal, FUTURE, eth.principal])
    expect(store.delete(FUTURE)).toBe(false)
    expect(textOf(userData)).toContain(UNREAD)
  })

  it('goes to the nearest record before it when the one it followed is forgotten, and first when none is left', () => {
    const userData = profileWith([monero, sol, eth], [2, UNREAD])
    const store = openStore(userData)
    expect(principalsOf(userData)).toEqual([monero.principal, sol.principal, FUTURE, eth.principal])
    store.delete(sol.principal)
    expect(principalsOf(userData)).toEqual([monero.principal, FUTURE, eth.principal])
    store.delete(monero.principal)
    expect(principalsOf(userData)).toEqual([FUTURE, eth.principal])
  })

  it('keeps several in their order, at the start, in the middle and at the end', () => {
    const userData = profileWith([monero, sol], [0, UNREAD], [1, SECOND], [3, LAST])
    const store = openStore(userData)
    expect(principalsOf(userData)).toEqual([FUTURE, `integration:${ORIGIN}#second`, monero.principal, `integration:${OTHER_ORIGIN}#last`, sol.principal])
    store.put({ ...sol, grantedAt: 8 })
    expect(principalsOf(userData)).toEqual([FUTURE, `integration:${ORIGIN}#second`, monero.principal, `integration:${OTHER_ORIGIN}#last`, sol.principal])
    expect(textOf(userData)).toContain(`${UNREAD},${SECOND},`)
  })

  it('does not make a save write the file when nothing readable changed', () => {
    const userData = profileWith([monero, sol], [1, UNREAD])
    const before = textOf(userData)
    const store = openStore(userData)
    store.put(store.get(monero.principal) ?? monero)
    expect(textOf(userData)).toBe(before)
  })

  it('is kept by a store that cannot write it, which writes nothing', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const before = textOf(userData)
    const session = new GrantStore(userData, { writable: false, log: quiet })
    session.put({ ...monero, grantedAt: 77 })
    expect(session.get(monero.principal)?.grantedAt).toBe(77)
    expect(textOf(userData)).toBe(before)
  })

  it('is read back, with everything it held, by a build that can read it', () => {
    const userData = profile()
    const stored = JSON.stringify({ ...monero, grantedAt: 'later' })
    writeGrants(userData, `{"version":1,"grants":[${stored}]}`)
    const store = openStore(userData)
    expect(store.list()).toEqual([])
    store.put(sol)
    expect(textOf(userData)).toContain(stored)
    writeGrants(userData, textOf(userData).replace('"grantedAt":"later"', '"grantedAt":3'))
    expect(openStore(userData).get(monero.principal)).toEqual(monero)
  })
})

describe('what a grant record this build can read holds that it does not know', () => {
  it('is kept as written with the record, and goes when the record is written anew', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${JSON.stringify(monero).slice(0, -1)}, "future": { "n": 1.0, "big": 12345678901234567890 }}]}`)
    const store = openStore(userData)
    store.put({ ...monero, grants: [{ id: 'crypto', risk: 8, optional: false, on: false }] })
    expect(textOf(userData)).toContain('"future":{ "n": 1.0, "big": 12345678901234567890 }')
    expect(openStore(userData).get(monero.principal)?.grants[0]?.on).toBe(false)
    store.put({ ...monero, declarationHash: '0'.repeat(64) })
    expect(textOf(userData)).not.toContain('future')
  })

  it('is kept for the file as well, in its place after the list', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${JSON.stringify(monero)}],"later": { "a": [1.0, 2] }, "more": 12345678901234567890}`)
    const store = openStore(userData)
    store.put({ ...monero, grantedAt: 9 })
    expect(textOf(userData)).toMatch(/\],"later":\{ "a": \[1\.0, 2\] \},"more":12345678901234567890\}$/)
    expect(JSON.parse(textOf(userData))).toMatchObject({ version: 1 })
  })

  it('is all the file says in the keys a record has: every key this build writes is one it knows', () => {
    const full = grantFor(nodeDeclaration('node', ['BTC_NET_0_1']), ORIGIN, {
      bundleHash: 'sha256:abc',
      conformance: { passed: 3, ran: 3, skipped: 1, failed: [], answered: 2, at: 9 },
      listPins: { ETH_0_1: 'pin' },
      publisher: { kind: 'owner', owner: `0x${'1'.repeat(40)}`, key: 'k' },
      stopped: { reason: 'not-recorded', at: 4 }
    })
    const userData = profile()
    openStore(userData).put(full)
    const reopened = openStore(userData)
    reopened.put({ ...full, grantedAt: 11 })
    const record = (JSON.parse(textOf(userData)) as { grants: Array<Record<string, unknown>> }).grants[0] ?? {}
    expect(Object.keys(record).sort()).toEqual(Object.keys(JSON.parse(JSON.stringify({ ...full, grantedAt: 11 })) as object).sort())
  })
})

describe('the unknown keys of a record that is taken out of a write', () => {
  it('come back with the record when it is put again, as the undo of a removal that could not be kept does', () => {
    const userData = profile()
    const stored = `${JSON.stringify(monero).slice(0, -1)},"future":{"n":1.0}}`
    writeGrants(userData, `{"version":1,"grants":[${stored},${JSON.stringify(sol)}]}`)
    const store = openStore(userData)
    const held = store.get(monero.principal)
    if (held === undefined) throw new Error('no record')
    store.delete(monero.principal)
    expect(textOf(userData)).not.toContain('future')
    store.put(held)
    expect(textOf(userData)).toContain('"future":{"n":1.0}')
    expect(principalsOf(userData)).toEqual([sol.principal, monero.principal])
  })

  it('come back with the record put again after another declaration replaced it, as a failed update does', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${JSON.stringify(monero).slice(0, -1)},"future":{"n":1.0}}]}`)
    const store = openStore(userData)
    const before = store.get(monero.principal)
    if (before === undefined) throw new Error('no record')
    store.put({ ...before, declarationHash: '1'.repeat(64), grantedAt: 20 })
    expect(textOf(userData)).not.toContain('future')
    store.put(before)
    expect(textOf(userData)).toContain('"future":{"n":1.0}')
  })
})

describe('the unknown keys of records taken out of a write, when more than the 256 carried are', () => {
  const KEYS = ',"future":{"n":1.0}}'
  /** A profile of 301 records with unknown keys, the first 300 replaced in place (a new `grantedAt`) in this session; the store, the records as read, the records now, and the last record. */
  function replacedInPlace (): { readonly userData: string, readonly store: GrantStore, readonly all: readonly IntegrationGrant[], readonly now: readonly IntegrationGrant[], readonly last: IntegrationGrant } {
    const userData = profile()
    const all = Array.from({ length: 301 }, (_, index) => grantFor(cryptoDeclaration(`c${String(index)}`)))
    writeGrants(userData, `{"version":1,"grants":[${all.map((grant) => `${JSON.stringify(grant).slice(0, -1)}${KEYS}`).join(',')}]}`)
    const store = openStore(userData)
    const last = all[300]
    if (last === undefined) throw new Error('no record')
    let now = all
    for (let from = 0; from < 300; from += 100) {
      now = now.map((grant, index) => index >= from && index < from + 100 ? { ...grant, grantedAt: grant.grantedAt + 1 } : grant)
      store.putAll(now.slice(from, from + 100))
    }
    expect(textOf(userData).split('"future"')).toHaveLength(2)
    return { userData, store, all, now, last }
  }

  it('keep the record that has just left as the newest, for the undo of its replacement', () => {
    const { userData, store, last } = replacedInPlace()
    store.put({ ...last, grantedAt: last.grantedAt + 1 })
    store.put(last)
    expect(textOf(userData)).toContain(KEYS.slice(1, -1))
    expect(textOf(userData).split('"future"')).toHaveLength(2)
  })

  it('keep the record that has just left as the newest, for the undo of its removal', () => {
    const { userData, store, last } = replacedInPlace()
    store.delete(last.principal)
    store.put(last)
    expect(textOf(userData)).toContain(KEYS.slice(1, -1))
  })

  it('keep the keys of the newest 256 records that left, and let go of the oldest', () => {
    const { userData, store, all } = replacedInPlace()
    store.putAll(all)
    const withKey = (JSON.parse(textOf(userData)) as { grants: Array<{ future?: unknown }> }).grants.flatMap((record, index) => record.future === undefined ? [] : [index])
    expect(withKey).toEqual([...Array.from({ length: 256 }, (_, index) => 44 + index), 300])
  })
})

describe('whether grants.json held every record of a site when it was read', () => {
  const wholeWith = (grants: string): GrantStore => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${grants}]}`)
    return openStore(userData)
  }

  it('is whole for every site when the file is not there, holds no record, or left nothing out', () => {
    expect(openStore(profile()).readWholeFor(ORIGIN)).toBe(true)
    expect(wholeWith('').readWholeFor(ORIGIN)).toBe(true)
    expect(wholeWith(JSON.stringify(monero)).readWholeFor(ORIGIN)).toBe(true)
  })

  it('is whole for the sites a kept record does not name, when every item left out was kept and names a site', () => {
    const store = wholeWith(`${UNREAD},${JSON.stringify(monero)}`)
    expect(store.readWholeFor(ORIGIN)).toBe(false)
    expect(store.readWholeFor(OTHER_ORIGIN)).toBe(true)
  })

  it('is whole for no site when an item was left out and not kept, or kept with no site, or the file holds no list', () => {
    for (const odd of [`${JSON.stringify(monero)},${JSON.stringify(monero)}`, '"a text"', `${UNREAD},{"type":"teleport"}`]) {
      const store = wholeWith(odd)
      expect([ORIGIN, OTHER_ORIGIN].map((origin) => store.readWholeFor(origin))).toEqual([false, false])
    }
    const userData = profile()
    writeGrants(userData, '{"version":1,"grants":7}')
    expect(openStore(userData).readWholeFor(OTHER_ORIGIN)).toBe(false)
    writeGrants(userData, '{"version":2,"grants":[]}')
    expect(openStore(userData).readWholeFor(OTHER_ORIGIN)).toBe(false)
  })
})

describe('how many records grants.json holds', () => {
  it('is at most the 1024 it reads, the records it cannot read counting as the others do', () => {
    const userData = profile()
    const records = Array.from({ length: 1022 }, (_, index) => JSON.stringify(grantFor(cryptoDeclaration(`c${String(index)}`))))
    writeGrants(userData, `{"version":1,"grants":[${[...records, UNREAD].join(',')}]}`)
    const store = openStore(userData)
    expect(store.roomForRecords()).toBe(1)
    store.put(grantFor(cryptoDeclaration('one')))
    expect(store.roomForRecords()).toBe(0)
    const before = textOf(userData)
    expect(() => { store.put(grantFor(cryptoDeclaration('two'))) }).toThrow(GrantStoreError)
    expect(store.get(grantFor(cryptoDeclaration('two')).principal)).toBeUndefined()
    expect(textOf(userData)).toBe(before)
    store.put({ ...grantFor(cryptoDeclaration('one')), grantedAt: 50 })
    expect(store.delete(grantFor(cryptoDeclaration('one')).principal)).toBe(true)
    expect(store.roomForRecords()).toBe(1)
  })
})

describe('no number of records erases one', () => {
  it('keeps the objects past the ones it reads, as the file has them', () => {
    const userData = profile()
    const records = Array.from({ length: 1027 }, (_, index) => JSON.stringify(grantFor(cryptoDeclaration(`c${String(index)}`))))
    const tail = [`{ "principal": "integration:${ORIGIN}#late", "n": 1.0 }`, '"not an object"', `{"principal":"integration:${ORIGIN}#last"}`]
    writeGrants(userData, `{"version":1,"grants":[${[...records.slice(0, 1024), ...tail].join(',')}]}`)
    const store = openStore(userData)
    expect(store.list()).toHaveLength(1024)
    expect(() => { store.put(grantFor(cryptoDeclaration('added'))) }).toThrow(GrantStoreError)
    store.put({ ...grantFor(cryptoDeclaration('c0')), grantedAt: 9 })
    const text = textOf(userData)
    expect(text).toContain(tail[0])
    expect(text).toContain(tail[2])
    expect(text).not.toContain('not an object')
    expect((JSON.parse(text) as { grants: unknown[] }).grants).toHaveLength(1024 + 2)
  })
})

describe('a grants.json that holds no list of records', () => {
  it('is copied beside itself and read as empty, and no save writes a file of its own over it', () => {
    const userData = profile()
    const odd = '{"version":1,"grants":{"monero":{"n":1}},"keep":true}'
    writeGrants(userData, odd)
    const store = openStore(userData)
    expect(store.list()).toEqual([])
    expect(() => { store.put(monero) }).toThrow(GrantStoreError)
    expect(readFileSync(`${pathOf(userData)}.corrupt`, 'utf8')).toBe(odd)
    expect(textOf(userData)).toBe(odd)
  })

  it.each([
    ['holds only its version', '{"version":1}'],
    ['is empty', '']
  ])('is set aside and kept the same way when the file %s', (_what, text) => {
    const userData = profile()
    writeGrants(userData, text)
    const store = openStore(userData)
    expect(store.list()).toEqual([])
    expect(() => { store.put(monero) }).toThrow(GrantStoreError)
    expect(readFileSync(`${pathOf(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(textOf(userData)).toBe(text)
  })

  it('reads the list the parsed file has when the key is repeated: the last one, whose records are kept as written', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[7],"grants":[${UNREAD}]}`)
    const store = openStore(userData)
    expect(store.list()).toEqual([])
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    store.put(monero)
    expect(textOf(userData)).toContain(UNREAD)
    expect(principalsOf(userData)).toEqual([FUTURE, monero.principal])
  })

  it('is not written over when no copy could be made', () => {
    const userData = profile()
    writeGrants(userData, '{"version":1,"grants":7}')
    for (let n = 0; n < 64; n += 1) mkdirSync(`${pathOf(userData)}.corrupt${n === 0 ? '' : `-${String(n)}`}`)
    const store = openStore(userData)
    expect(() => { store.put(monero) }).toThrow(GrantStoreError)
    expect(textOf(userData)).toBe('{"version":1,"grants":7}')
  })
})

describe('a readable record for a principal a kept record names', () => {
  it('is refused, and the kept record stays', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const before = textOf(userData)
    const store = openStore(userData)
    const future = grantFor(cryptoDeclaration('future'))
    expect(future.principal).toBe(FUTURE)
    expect(() => { store.put(future) }).toThrow(GrantStoreError)
    expect(() => { store.putAll([{ ...monero, grantedAt: 4 }, future]) }).toThrow(GrantStoreError)
    expect(store.get(monero.principal)?.grantedAt).toBe(3)
    expect(textOf(userData)).toBe(before)
  })

  it('is let change when it was read beside the kept one, which stays', () => {
    const userData = profile()
    const readable = JSON.stringify(grantFor(cryptoDeclaration('future')))
    writeGrants(userData, `{"version":1,"grants":[${UNREAD},${readable}]}`)
    const store = openStore(userData)
    expect(store.list().map((grant) => grant.principal)).toEqual([FUTURE])
    store.put({ ...grantFor(cryptoDeclaration('future')), grantedAt: 12 })
    expect(textOf(userData)).toContain(UNREAD)
    expect(principalsOf(userData)).toEqual([FUTURE, FUTURE])
  })
})

describe('what a store says it holds for a kept record', () => {
  it('names its sites, as written and as the registry spells them, its principals, its id and its bundle', () => {
    const userData = profileWith([monero], [0, UNREAD], [1, `{"principal":"integration:${OTHER_ORIGIN}#far","origin":"${OTHER_ORIGIN}/","declarationId":"far","grantedAt":"x"}`])
    const store = openStore(userData)
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    expect(store.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
    expect(store.holdsUnreadable('https://nothing.example')).toBe(false)
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [FUTURE], unnamed: false })
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [`integration:${OTHER_ORIGIN}#far`], unnamed: false })
    expect(store.holdsUnreadableId(`${ORIGIN}#future`)).toBe(true)
    expect(store.holdsUnreadableId(`${ORIGIN}#monero`)).toBe(false)
    expect([...store.unreadBundles()]).toEqual(['sha256:feed'])
    writeGrants(userData, textOf(userData).replace(UNREAD, '').replace('[,', '['))
    const mended = openStore(userData)
    expect(mended.holdsUnreadable(ORIGIN)).toBe(false)
    expect(mended.unreadBundles().size).toBe(0)
  })

  it('says a record that names a site and no principal holds the principals of the site that cannot be told', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[{"origin":"${ORIGIN}","type":"teleport"},{"principal":"integration:${OTHER_ORIGIN}#x","type":"teleport"}]}`)
    const store = openStore(userData)
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [], unnamed: true })
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [`integration:${OTHER_ORIGIN}#x`], unnamed: false })
  })
})

describe('a kept record that names no site', () => {
  const NAMELESS = '{"type":"teleport"}'
  const nameless = (...records: string[]): GrantStore => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${[...records, JSON.stringify(monero)].join(',')}]}`)
    return openStore(userData)
  }

  it('may be anyone\'s, so every site holds it and the principals of every site cannot be told, as a row that names no site', () => {
    const store = nameless(NAMELESS)
    for (const origin of [ORIGIN, OTHER_ORIGIN, 'https://nothing.example']) {
      expect(store.holdsUnreadable(origin)).toBe(true)
      expect(store.unreadPrincipalsOf(origin)).toEqual({ principals: [], unnamed: true })
    }
  })

  it('adds the principals of the records that do name the site, to the doubt about the rest', () => {
    const store = nameless(NAMELESS, UNREAD)
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [FUTURE], unnamed: true })
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [], unnamed: true })
  })

  it('stays out of the way of a file whose kept records all name a site', () => {
    const store = nameless(UNREAD)
    expect(store.holdsUnreadable(OTHER_ORIGIN)).toBe(false)
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [], unnamed: false })
  })
})

describe('a principal a kept record writes that is not exactly the one of an integration', () => {
  it('names no principal, as in a row, so the site it names holds every integration it has', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[{"principal":"integration:https://Site.example#a","origin":"https://Site.example","declarationId":"a","type":"teleport"},{"principal":"integration:${OTHER_ORIGIN}#b","origin":"${OTHER_ORIGIN}/","declarationId":"b","type":"teleport"}]}`)
    const store = openStore(userData)
    expect(store.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [], unnamed: true })
    expect(store.holdsUnreadableId(`${ORIGIN}#a`)).toBe(false)
    expect(store.unreadPrincipalsOf(OTHER_ORIGIN)).toEqual({ principals: [`integration:${OTHER_ORIGIN}#b`], unnamed: false })
  })
})

describe('the bundle a kept record says it runs from', () => {
  const UNREADABLE = `{"principal":"${FUTURE}","origin":"${ORIGIN}","declarationId":"future","type":"teleport","bundleHash":{"cid":"bafy"}}`
  const NONE = `{"principal":"integration:${ORIGIN}#second","origin":"${ORIGIN}","declarationId":"second","type":"teleport"}`

  it('is taken to be the files the site is pinned to now when the record writes it in a form this build cannot read as text', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${UNREADABLE}]}`)
    const store = openStore(userData)
    expect(store.keepsBundleOf(ORIGIN)).toBe(true)
    expect(store.keepsBundleOf(OTHER_ORIGIN)).toBe(false)
    expect([...store.unreadBundlesOf(ORIGIN)]).toEqual([])
    expect([...store.unreadBundlesOf(ORIGIN, 'sha256:pinned')]).toEqual(['sha256:pinned'])
    expect([...store.unreadBundlesOf(OTHER_ORIGIN, 'sha256:pinned')]).toEqual([])
  })

  it('is the text it writes when that is text, and a record that writes none names no bundle', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${NONE},${UNREAD}]}`)
    const store = openStore(userData)
    expect(store.keepsBundleOf(ORIGIN)).toBe(true)
    expect([...store.unreadBundlesOf(ORIGIN, 'sha256:pinned')]).toEqual(['sha256:feed'])
    const bare = profile()
    writeGrants(bare, `{"version":1,"grants":[${NONE}]}`)
    expect(openStore(bare).keepsBundleOf(ORIGIN)).toBe(false)
  })

  it('is unreadable when the record writes null, a number or a text too long to be a hash', () => {
    for (const written of ['null', '7', `"${'a'.repeat(5000)}"`]) {
      const userData = profile()
      writeGrants(userData, `{"version":1,"grants":[${UNREADABLE.replace('{"cid":"bafy"}', written)}]}`)
      expect(openStore(userData).keepsBundleOf(ORIGIN)).toBe(true)
    }
  })
})

describe('a kept grant record', () => {
  const node = nodeDeclaration('node', ['BTC_NET_0_1'])
  const would = grantFor(node)

  it('grants nothing: the store never returns it and the broker\'s check of the sockets reads no record', () => {
    const userData = profile()
    // The row of an integration that is installed, and the record of what it may do, which this build cannot read.
    createIntegrationsService({ userData, privateSession: false, log: quiet }).change((rows) => add(rows, installed(node, 'BTC_NET_0_1')))
    writeGrants(userData, `{"version":1,"grants":[${JSON.stringify({ ...would, grantedAt: 'yesterday' })}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    expect(service.entries().some((entry) => entry.principal === would.principal)).toBe(true)
    expect(service.grants.get(would.principal)).toBeUndefined()
    expect(service.grants.list()).toEqual([])
    expect(service.grants.stopped().size).toBe(0)
    expect(holdsEgress(service, would.principal)).toBe(false)
    expect(textOf(userData)).toContain('"grantedAt":"yesterday"')
    // The same record, readable, is what would have granted it.
    writeGrants(userData, `{"version":1,"grants":[${JSON.stringify(would)}]}`)
    expect(holdsEgress(createIntegrationsService({ userData, privateSession: false, log: quiet }), would.principal)).toBe(true)
  })

  it('writes no file in a private session', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${UNREAD}]}`)
    const before = textOf(userData)
    const service = createIntegrationsService({ userData, privateSession: true, log: quiet })
    expect(service.grants.list()).toEqual([])
    expect(textOf(userData)).toBe(before)
    expect(existsSync(`${pathOf(userData)}.corrupt`)).toBe(false)
  })
})

describe('the sites a kept record is kept for', () => {
  const OTHER = `{"principal":"integration:${OTHER_ORIGIN}#far","origin":"${OTHER_ORIGIN}/","declarationId":"far","type":"teleport"}`

  it('are listed once each, by the origin the registry spells, with how many records and whether one says it runs from a bundle', () => {
    const userData = profileWith([monero], [0, UNREAD], [1, SECOND], [2, OTHER])
    expect(openStore(userData).keptSites()).toEqual([
      { origin: OTHER_ORIGIN, records: 1, bundle: false, alsoFor: [] },
      { origin: ORIGIN, records: 2, bundle: true, alsoFor: [] }
    ].sort((a, b) => a.origin < b.origin ? -1 : 1))
    expect(openStore(userData).keptNamingFor(ORIGIN).length).toBe(2)
    expect(openStore(userData).keptNamingFor('https://none.example').length).toBe(0)
  })

  it('are none when nothing is kept', () => {
    expect(openStore(profileWith([monero])).keptSites()).toEqual([])
  })
})

describe('setting aside the records kept for a site', () => {
  const copiesIn = (userData: string): string[] => readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))
  const OTHER = `{"principal":"integration:${OTHER_ORIGIN}#far","origin":"${OTHER_ORIGIN}","declarationId":"far","type":"teleport"}`

  it('copies the file as it is, then writes it without the records kept for that site and with everything else as it was', () => {
    const userData = profileWith([monero, sol], [1, UNREAD], [2, OTHER])
    const before = textOf(userData)
    const store = openStore(userData)
    expect(store.setAsideKept(ORIGIN, 1234)).toEqual({ records: 1, copy: 'grants.set-aside-1234.json' })
    expect(readFileSync(join(userData, 'integrations', 'grants.set-aside-1234.json'), 'utf8')).toBe(before)
    expect(textOf(userData)).not.toContain(UNREAD)
    expect(textOf(userData)).toContain(OTHER)
    expect(principalsOf(userData)).toEqual([monero.principal, `integration:${OTHER_ORIGIN}#far`, sol.principal])
    const reopened = openStore(userData)
    expect(reopened.holdsUnreadable(ORIGIN)).toBe(false)
    expect(reopened.keepsBundleOf(ORIGIN)).toBe(false)
    expect(reopened.unreadPrincipalsOf(ORIGIN)).toEqual({ principals: [], unnamed: false })
    expect(reopened.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
    expect(reopened.readWholeFor(ORIGIN)).toBe(true)
  })

  it('frees the site in the open store at once, and a file that is whole again reads as whole', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const store = openStore(userData)
    expect(store.readWholeFor(OTHER_ORIGIN)).toBe(true)
    store.setAsideKept(ORIGIN, 1)
    expect(store.holdsUnreadable(ORIGIN)).toBe(false)
    expect(store.keptSites()).toEqual([])
    expect(store.roomForRecords()).toBe(1023)
  })

  it('keeps the unknown keys of a readable record and of the file as the file has them', () => {
    const userData = profile()
    writeGrants(userData, `{"version":1,"grants":[${UNREAD}],"future":{"a":1.0}}`)
    openStore(userData).setAsideKept(ORIGIN, 2)
    expect(textOf(userData)).toBe('{"version":1,"grants":[],"future":{"a":1.0}}')
  })

  it('writes nothing and makes no copy for a site that has no kept record', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const before = textOf(userData)
    expect(() => openStore(userData).setAsideKept(OTHER_ORIGIN, 3)).toThrow(GrantStoreError)
    expect(textOf(userData)).toBe(before)
    expect(copiesIn(userData)).toEqual([])
  })

  it('writes nothing in a private session, which holds its records in memory', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const before = textOf(userData)
    const store = new GrantStore(userData, { writable: false, log: quiet })
    expect(() => store.setAsideKept(ORIGIN, 4)).toThrow(GrantStoreError)
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    expect(textOf(userData)).toBe(before)
    expect(copiesIn(userData)).toEqual([])
  })

  it('leaves the records alone when the copy cannot be made: nothing is set aside without a copy', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const before = textOf(userData)
    mkdirSync(join(userData, 'integrations', 'grants.set-aside-5.json'))
    const store = openStore(userData)
    expect(() => store.setAsideKept(ORIGIN, 5)).toThrow(GrantStoreError)
    expect(textOf(userData)).toBe(before)
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
  })
})

describe('a kept record that names two sites', () => {
  const TWO = `{"principal":"integration:${OTHER_ORIGIN}#two","origin":"${ORIGIN}","declarationId":"zzz","type":"teleport"}`

  it('counts for each site and tells each the other, so the card of one can say what setting aside does to the other', () => {
    const userData = profileWith([monero], [0, TWO])
    expect(openStore(userData).keptSites()).toEqual([
      { origin: OTHER_ORIGIN, records: 1, bundle: false, alsoFor: [ORIGIN] },
      { origin: ORIGIN, records: 1, bundle: false, alsoFor: [OTHER_ORIGIN] }
    ].sort((a, b) => a.origin < b.origin ? -1 : 1))
  })

  it('is set aside for both sites by setting it aside for one, and the principal it names is held by no record afterwards', () => {
    const userData = profileWith([monero], [0, TWO])
    const store = openStore(userData)
    expect(store.keptNamingFor(ORIGIN)).toEqual([{ origins: expect.arrayContaining([ORIGIN, OTHER_ORIGIN]) as string[], principals: [`integration:${OTHER_ORIGIN}#two`, `integration:${ORIGIN}#zzz`], unnamed: false }])
    store.setAsideKept(ORIGIN, 9)
    expect(store.holdsUnreadable(OTHER_ORIGIN)).toBe(false)
    expect(store.keptSites()).toEqual([])
  })
})

describe('which kept records would still hold a principal once the records of one site are set aside', () => {
  const NAMING_SAME = `{"principal":"integration:${OTHER_ORIGIN}#two","origin":"${OTHER_ORIGIN}","declarationId":"two","type":"teleport"}`
  const TWO = `{"principal":"integration:${OTHER_ORIGIN}#two","origin":"${ORIGIN}","declarationId":"zzz","type":"teleport"}`
  const UNNAMED_OTHER = `{"origin":"${OTHER_ORIGIN}","type":"teleport"}`

  it('counts a record that names the principal and not the site being set aside, and a record of its site that names none', () => {
    const named = openStore(profileWith([monero], [0, TWO], [1, NAMING_SAME]))
    expect(named.heldBesides(ORIGIN, `integration:${OTHER_ORIGIN}#two`)).toBe(true)
    expect(named.heldBesides(ORIGIN, `integration:${OTHER_ORIGIN}#three`)).toBe(false)
    const unnamed = openStore(profileWith([monero], [0, TWO], [1, UNNAMED_OTHER]))
    expect(unnamed.heldBesides(ORIGIN, `integration:${OTHER_ORIGIN}#three`)).toBe(true)
    expect(openStore(profileWith([monero], [0, TWO])).heldBesides(ORIGIN, `integration:${OTHER_ORIGIN}#two`)).toBe(false)
  })
})

describe('the copy and the write of a set-aside', () => {
  const copiesIn = (userData: string): string[] => readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))

  it('runs what the caller asked between the copy and the write, with the copy there and the file unchanged', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const before = textOf(userData)
    const seen: Array<{ copies: string[], text: string }> = []
    openStore(userData).setAsideKept(ORIGIN, 11, () => { seen.push({ copies: copiesIn(userData), text: textOf(userData) }) })
    expect(seen).toEqual([{ copies: ['grants.set-aside-11.json'], text: before }])
  })

  it('takes the copy away and keeps the records when what the caller asked for fails: nothing was set aside', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const before = textOf(userData)
    const store = openStore(userData)
    expect(() => store.setAsideKept(ORIGIN, 12, () => { throw new Error('the grants of the principal could not be removed') })).toThrow(GrantStoreError)
    expect(copiesIn(userData)).toEqual([])
    expect(textOf(userData)).toBe(before)
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
  })

  it('takes the stray copy away and keeps the records when the write fails after the copy was made', () => {
    const userData = profileWith([monero], [1, UNREAD])
    const store = openStore(userData)
    expect(() => store.setAsideKept(ORIGIN, 13, () => { rmSync(pathOf(userData)); mkdirSync(pathOf(userData)) })).toThrow()
    expect(copiesIn(userData)).toEqual([])
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    expect(store.keptSites().map((site) => site.origin)).toEqual([ORIGIN])
  })

  it('lists the copies it kept, the newest first, and not the other files of the folder', () => {
    const userData = profileWith([monero], [1, UNREAD], [2, LAST])
    const store = openStore(userData)
    expect(store.setAsideCopies()).toEqual([])
    store.setAsideKept(ORIGIN, 1000)
    store.setAsideKept(OTHER_ORIGIN, 2000)
    writeFileSync(join(userData, 'integrations', 'grants.set-aside-notes.json'), '{}')
    expect(store.setAsideCopies()).toEqual([{ name: 'grants.set-aside-2000.json', at: 2000 }, { name: 'grants.set-aside-1000.json', at: 1000 }])
  })
})
