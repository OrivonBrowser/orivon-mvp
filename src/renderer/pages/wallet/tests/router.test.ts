import { describe, expect, it } from 'vitest'
import { pathFor, placeFor } from '../router.js'
import { WALLET_VIEWS, SIDEBAR } from '../registry.js'
import { SITE_REASONS, refusalWords } from '../words.js'

describe('placeFor', () => {
  it.each([['/'], [''], ['/accounts']])('reads %j as the accounts', (path) => {
    expect(placeFor(path).place).toEqual({ view: 'accounts' })
  })

  it('leaves the address the wallet opens at, and the accounts address, as they are', () => {
    expect(placeFor('/').canonical).toBeNull()
    expect(placeFor('/accounts').canonical).toBeNull()
  })

  it('reads an account by its id, whatever the id holds', () => {
    const id = 'a b/c:d'
    expect(placeFor(`/accounts/${encodeURIComponent(id)}`)).toEqual({ place: { view: 'account', id }, canonical: null })
  })

  it('reads the import place', () => {
    expect(placeFor('/import')).toEqual({ place: { view: 'import' }, canonical: null })
  })

  it('reads /send as the place to send from, and the address as it is', () => {
    expect(placeFor('/send')).toEqual({ place: { view: 'send' }, canonical: null })
    expect(placeFor('/send/extra')).toEqual({ place: { view: 'send' }, canonical: '/send' })
  })

  it('reads nothing from the query or the hash of the send address: a link never fills the form in, and loses what it carried', () => {
    const asked = placeFor('/send', '?to=alice.eth&amount=1&asset=USDC', '#bob.eth')
    expect(asked).toEqual({ place: { view: 'send' }, canonical: '/send' })
    expect(JSON.stringify(asked)).not.toMatch(/alice|bob|USDC|amount/)
    expect(placeFor('/send', '?to=alice.eth')).toEqual({ place: { view: 'send' }, canonical: '/send' })
    expect(Object.keys(asked.place)).toEqual(['view'])
  })

  it.each([['addresses'], ['connections'], ['activity']] as const)('reads /%s as its own place, and the address as it is', (view) => {
    expect(placeFor(`/${view}`)).toEqual({ place: { view }, canonical: null })
    expect(placeFor(`/${view}/extra`)).toEqual({ place: { view }, canonical: `/${view}` })
  })

  it.each([
    ['/somewhere/else'],
    ['/accounts/%E0%A4%A'],
    [`/accounts/${'x'.repeat(65)}`]
  ])('shows the accounts for %s, which names no place of this page, and says the address to show', (path) => {
    expect(placeFor(path)).toEqual({ place: { view: 'accounts' }, canonical: '/accounts' })
  })

  it('reads nothing from the query or the hash of the activity address, the one a confirmation with no tab is asked over', () => {
    expect(placeFor('/activity', '?filter=sent&site=https://evil.example', '#row-3')).toEqual({ place: { view: 'activity' }, canonical: '/activity' })
    expect(placeFor('/connections', '?turnOff=https://a.example')).toEqual({ place: { view: 'connections' }, canonical: '/connections' })
  })

  it('reads nothing from a query or a hash: an import address never fills a phrase in, and loses the text it carried', () => {
    const words = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
    const withQuery = placeFor('/import', `?words=${encodeURIComponent(words)}&label=Mine`)
    expect(withQuery).toEqual({ place: { view: 'import' }, canonical: '/import' })
    expect(placeFor('/import', '', `#${encodeURIComponent(words)}`)).toEqual({ place: { view: 'import' }, canonical: '/import' })
    expect(JSON.stringify(withQuery)).not.toContain('abandon')
  })

  it.each([
    ['/reveal', '', ''],
    ['/create', '', ''],
    ['/remove', '', ''],
    ['/accounts/a1/reveal', '', ''],
    ['/accounts/a1/remove', '', ''],
    ['/accounts/a1', '?reveal=1', ''],
    ['/accounts/a1', '', '#backup']
  ])('opens nothing by itself: %s%s%s names only the accounts or one account', (path, search, hash) => {
    const { place } = placeFor(path, search, hash)
    expect(['accounts', 'account']).toContain(place.view)
    expect(Object.keys(place).sort()).toEqual(place.view === 'account' ? ['id', 'view'] : ['view'])
  })

  it('keeps only the first two segments of an account address', () => {
    expect(placeFor('/accounts/a1/extra')).toEqual({ place: { view: 'account', id: 'a1' }, canonical: '/accounts/a1' })
  })
})

describe('pathFor', () => {
  it.each([
    [{ view: 'accounts' } as const, '/accounts'],
    [{ view: 'import' } as const, '/import'],
    [{ view: 'send' } as const, '/send'],
    [{ view: 'addresses' } as const, '/addresses'],
    [{ view: 'connections' } as const, '/connections'],
    [{ view: 'activity' } as const, '/activity'],
    [{ view: 'account', id: 'a b' } as const, '/accounts/a%20b']
  ])('writes the address of %j', (place, path) => {
    expect(pathFor(place)).toBe(path)
    expect(placeFor(path).place).toEqual(place)
  })
})

describe('the registry', () => {
  it('has a view for every place and a sidebar line that stays marked for the places under it', () => {
    expect(Object.keys(WALLET_VIEWS).sort()).toEqual(['account', 'accounts', 'activity', 'addresses', 'connections', 'import', 'send'])
    expect(SIDEBAR.map((item) => item.label)).toEqual(['Accounts', 'Send', 'Addresses', 'Connections', 'Activity'])
    expect(SIDEBAR[0]?.views).toEqual(['accounts', 'account', 'import'])
    for (const item of SIDEBAR.slice(1)) expect(item.views).toEqual([item.place.view])
    expect(SIDEBAR.flatMap((item) => item.views).sort()).toEqual(Object.keys(WALLET_VIEWS).sort())
  })
})

describe('refusalWords', () => {
  it('is null for a reply that is not a refusal', () => {
    expect(refusalWords({ ok: true })).toBeNull()
    expect(refusalWords(undefined)).toBeNull()
    expect(refusalWords('no')).toBeNull()
  })

  it('says the words of the page for a reason it knows, nothing for a cancel, and a plain line for any other', () => {
    expect(refusalWords({ ok: false, reason: 'invalid-phrase' })).toBe('Not a valid recovery phrase')
    expect(refusalWords({ ok: false, reason: 'private' })).toBe('The Orivon wallet is not available in a private window.')
    expect(refusalWords({ ok: false, reason: 'cancelled' })).toBe('')
    expect(refusalWords({ ok: false, reason: 'toString' })).toBe('Something went wrong. Nothing was changed.')
    expect(refusalWords({ ok: false })).toBe('Something went wrong. Nothing was changed.')
  })

  it('says a view of the sites\' addresses own words where they differ, and the page\'s for the rest', () => {
    expect(refusalWords({ ok: false, reason: 'not-saved' }, SITE_REASONS)).toBe('Your change could not be saved, so nothing was changed.')
    expect(refusalWords({ ok: false, reason: 'invalid-label' }, SITE_REASONS)).toBe('That name cannot be used. Use one line of 1 to 60 characters.')
    expect(refusalWords({ ok: false, reason: 'not-connected' }, SITE_REASONS)).toBe('That site is no longer connected.')
    expect(refusalWords({ ok: false, reason: 'toString' }, SITE_REASONS)).toBe('Something went wrong. Nothing was changed.')
    expect(refusalWords({ ok: false, reason: 'not-saved' })).toBe('The account could not be saved, so nothing was changed.')
  })
})
