import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createAccountSpecificGrants } from '../account-specific-grant.js'
import type { AccountSpecificGrant } from '../account-specific-grant.js'

const SITE = 'https://token-site.eth'
const OTHER = 'https://other-site.eth'
const TOKEN = `integration:${SITE}#token`
const HASH = 'a'.repeat(64)
const NEWER = 'b'.repeat(64)

const grant = (extra: Partial<AccountSpecificGrant> = {}): AccountSpecificGrant =>
  ({ principal: TOKEN, origin: SITE, declarationHash: HASH, account: { entryId: 'builtin:orivon-mnemonic', accountId: 'main', label: 'Main account' }, duration: 'remembered', givenUnder: 'checked', ...extra })
const fileIn = (): string => join(mkdtempSync(join(tmpdir(), 'orivon-acct-')), 'integrations', 'account-specific.json')

describe('the Account (specific) grants', () => {
  it('hands no Account use to an integration that was never granted one', () => {
    const store = createAccountSpecificGrants(null)
    expect(store.get(TOKEN, SITE, HASH)).toBeUndefined()
    expect(store.ofOrigin(SITE)).toEqual([])
  })

  it('keeps a grant by principal and scoped origin and answers it only for the declaration it was given for', () => {
    const store = createAccountSpecificGrants(null)
    expect(store.grant(grant())).toBe(true)
    expect(store.get(TOKEN, SITE, HASH)?.account.accountId).toBe('main')
    expect(store.get(TOKEN, OTHER, HASH)).toBeUndefined()
    expect(store.get(`integration:${SITE}#other`, SITE, HASH)).toBeUndefined()
  })

  it('drops the grant when the site declares the integration differently, so the next use asks again', () => {
    const store = createAccountSpecificGrants(null)
    store.grant(grant())
    expect(store.get(TOKEN, SITE, NEWER)).toBeUndefined()
    expect(store.get(TOKEN, SITE, HASH)).toBeUndefined()
  })

  it('ends a grant given for this time with the site\'s last page and keeps one that was remembered', () => {
    const store = createAccountSpecificGrants(null)
    store.grant(grant({ duration: 'this-time' }))
    store.grant(grant({ principal: `integration:${SITE}#kept`, duration: 'remembered' }))
    store.endVisit(TOKEN)
    expect(store.get(TOKEN, SITE, HASH)).toBeUndefined()
    store.endVisit(`integration:${SITE}#kept`)
    expect(store.get(`integration:${SITE}#kept`, SITE, HASH)).toBeDefined()
  })

  it('takes a grant back when it is switched off, and says whether there was one', () => {
    const store = createAccountSpecificGrants(null)
    store.grant(grant())
    expect(store.revoke(TOKEN, SITE)).toBe(true)
    expect(store.get(TOKEN, SITE, HASH)).toBeUndefined()
    expect(store.revoke(TOKEN, SITE)).toBe(false)
  })

  it('forgets every grant of an integration of one origin and nothing of another', () => {
    const store = createAccountSpecificGrants(null)
    store.grant(grant())
    store.grant(grant({ principal: `integration:${SITE}#second`, duration: 'this-time' }))
    store.grant(grant({ principal: `integration:${OTHER}#token`, origin: OTHER }))
    expect(store.forgetOrigin(SITE)).toBe(2)
    expect(store.ofOrigin(SITE)).toEqual([])
    expect(store.ofOrigin(OTHER)).toHaveLength(1)
  })

  it('forgets everything on Clear data', () => {
    const store = createAccountSpecificGrants(null)
    store.grant(grant())
    store.grant(grant({ principal: `integration:${OTHER}#token`, origin: OTHER }))
    store.decline(TOKEN, SITE)
    expect(store.forgetAll()).toBe(2)
    expect(store.all()).toEqual([])
    expect(store.declined(TOKEN, SITE)).toBe(false)
  })

  it('spares the grants and the declines of the principals it is told to keep, in a Delete and in Clear data', () => {
    const store = createAccountSpecificGrants(null)
    const kept = `integration:${SITE}#second`
    store.grant(grant())
    store.grant(grant({ principal: kept }))
    store.decline(TOKEN, SITE)
    store.decline(kept, SITE)
    expect(store.forgetOrigin(SITE, (principal) => principal === kept)).toBe(1)
    expect(store.ofOrigin(SITE).map((each) => each.principal)).toEqual([kept])
    expect(store.declined(TOKEN, SITE)).toBe(false)
    expect(store.declined(kept, SITE)).toBe(true)
    expect(store.forgetAll((principal) => principal === kept)).toBe(0)
    expect(store.all().map((each) => each.principal)).toEqual([kept])
    expect(store.forgetAll()).toBe(1)
  })

  it('drops every grant of an integration the person added to the browser, whatever its duration', () => {
    const store = createAccountSpecificGrants(null)
    store.grant(grant())
    store.dropPrincipal(TOKEN)
    expect(store.get(TOKEN, SITE, HASH)).toBeUndefined()
  })

  it('remembers a decline for the visit only', () => {
    const store = createAccountSpecificGrants(null)
    store.decline(TOKEN, SITE)
    expect(store.declined(TOKEN, SITE)).toBe(true)
    expect(store.declined(TOKEN, OTHER)).toBe(false)
    store.endVisit(TOKEN)
    expect(store.declined(TOKEN, SITE)).toBe(false)
  })

  it('refuses a grant it would not read back', () => {
    const store = createAccountSpecificGrants(null)
    expect(store.grant(grant({ declarationHash: 'short' }))).toBe(false)
    expect(store.grant(grant({ origin: 'https://token-site.eth/path' }))).toBe(false)
    expect(store.grant(grant({ origin: OTHER }))).toBe(false)
    expect(store.grant(grant({ principal: SITE }))).toBe(false)
    expect(store.grant(grant({ account: { entryId: '', accountId: 'main', label: 'Main' } }))).toBe(false)
    expect(store.all()).toEqual([])
  })

  it('tells a listener of every change', () => {
    const store = createAccountSpecificGrants(null)
    let heard = 0
    const stop = store.onChange(() => { heard += 1 })
    store.grant(grant())
    store.revoke(TOKEN, SITE)
    stop()
    store.grant(grant())
    expect(heard).toBe(2)
  })

  describe('on disk', () => {
    it('writes a remembered grant and reads it back, and writes nothing of a grant given for this time', async () => {
      const path = fileIn()
      const store = createAccountSpecificGrants(path)
      store.grant(grant())
      store.grant(grant({ principal: `integration:${SITE}#once`, duration: 'this-time' }))
      await store.flush()
      const written = JSON.parse(readFileSync(path, 'utf8')) as { grants: Array<{ principal: string }> }
      expect(written.grants.map((each) => each.principal)).toEqual([TOKEN])
      const again = createAccountSpecificGrants(path)
      expect(again.get(TOKEN, SITE, HASH)?.duration).toBe('remembered')
      expect(again.get(TOKEN, SITE, HASH)?.givenUnder).toBe('checked')
      expect(again.persistent).toBe(true)
    })

    it('writes the removal of a grant', async () => {
      const path = fileIn()
      const store = createAccountSpecificGrants(path)
      store.grant(grant())
      await store.flush()
      store.forgetOrigin(SITE)
      await store.flush()
      expect(createAccountSpecificGrants(path).all()).toEqual([])
    })

    it('writes nothing in a private session', async () => {
      const store = createAccountSpecificGrants(null)
      store.grant(grant())
      await store.flush()
      expect(store.persistent).toBe(false)
    })

    it('starts empty from a file that is corrupt, of another version, or holds entries it would not accept', () => {
      const path = fileIn()
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, '{ not json')
      expect(createAccountSpecificGrants(path).all()).toEqual([])
      writeFileSync(path, JSON.stringify({ version: 9, grants: [grant()] }))
      expect(createAccountSpecificGrants(path).all()).toEqual([])
      writeFileSync(path, JSON.stringify({ version: 1, grants: [{ ...grant(), declarationHash: 'x' }, { ...grant(), origin: 'ftp://nope' }, grant()] }))
      expect(createAccountSpecificGrants(path).all()).toHaveLength(1)
    })
  })
})
