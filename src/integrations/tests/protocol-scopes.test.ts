// The scopes of the schemes a site serves on the fly: which tabs are in one, which request carries its token, what a scope claims while it is live,
// and every way it ends. The token is what a request to a scheme's host is told apart by, so it is only ever given to a tab in the scope, on a page of the scheme.
import { describe, expect, it } from 'vitest'
import { createProtocolScopes } from '../protocol-scopes.js'
import type { ScopeSite } from '../protocol-scopes.js'

const site = (over: Partial<ScopeSite> = {}): ScopeSite => ({ origin: 'https://fixa.eth', declarationId: 'fix', name: 'Fixture protocol', scheme: 'fixproto', followsNames: false, site: 'fixa.eth', ...over })

function table () {
  let tokens = 0
  let handles = 0
  const scopes = createProtocolScopes({ token: () => `token${String(++tokens).padStart(17, '0')}`, handle: () => `s${String(++handles).padStart(5, '0')}` })
  const changes: number[] = []
  scopes.onChange(() => { changes.push(scopes.claims().length) })
  return { scopes, changes }
}

describe('opening a scope', () => {
  it('gives a tab of the site the scope of a scheme, with a token no other scope has, and claims the scheme for it', () => {
    const { scopes, changes } = table()
    const scope = scopes.open(site(), 7)
    expect(scope).toMatchObject({ origin: 'https://fixa.eth', declarationId: 'fix', scheme: 'fixproto', token: 'token00000000000000001', handle: 's00001' })
    expect(scopes.scopeOfTab(7)).toBe(scope)
    expect(scopes.claims()).toEqual([{ scheme: 'fixproto', followsNames: false, by: { row: 's00001', name: 'Fixture protocol', site: 'fixa.eth' }, onlyFrom: 'fixa.eth' }])
    expect(changes).toEqual([1])
  })

  it('puts a second tab in the scope the site already has for the scheme, with the same token', () => {
    const { scopes, changes } = table()
    const first = scopes.open(site(), 7)
    const second = scopes.open(site(), 8)
    expect(second?.token).toBe(first?.token)
    expect(scopes.scopeOfTab(8)).toBe(second)
    expect(changes).toEqual([1])
  })

  it('gives another site no scope for a scheme a scope holds, and the same site another declaration none either: one scheme, one scope', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    expect(scopes.open(site({ origin: 'https://fixb.eth', site: 'fixb.eth' }), 9)).toBeUndefined()
    expect(scopes.open(site({ declarationId: 'other' }), 9)).toBeUndefined()
    expect(scopes.scopeOfTab(9)).toBeUndefined()
  })

  it('moves a tab that was in one scope to the scope it opens, and ends a scope left with no tab', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    const other = scopes.open(site({ scheme: 'otherproto', declarationId: 'o' }), 7)
    expect(scopes.scopeOfTab(7)).toBe(other)
    expect(scopes.claims().map((claim) => claim.scheme)).toEqual(['otherproto'])
  })

  it('carries the words of the claim: whether it follows names, and the loading screen', () => {
    const { scopes } = table()
    scopes.open(site({ followsNames: true, loadingScreen: { title: 'Fetching', detail: 'from the fixture' } }), 7)
    expect(scopes.claims()[0]).toMatchObject({ followsNames: true, loadingScreen: { title: 'Fetching', detail: 'from the fixture' } })
  })
})

describe('a scope whose declaration reaches a node', () => {
  it('claims the scheme as one that does, and a scope that does not claims it as no such scheme', () => {
    const { scopes } = table()
    scopes.open(site({ reachesNode: true }), 7)
    expect(scopes.claims()[0]).toMatchObject({ reachesNode: true })
    const other = table().scopes
    other.open(site(), 7)
    expect(other.claims()[0]).not.toHaveProperty('reachesNode')
  })
})

describe('the token a request is stamped with', () => {
  const ask = (scopes: ReturnType<typeof table>['scopes'], over: Partial<{ tab: number | undefined, host: string, top: string | undefined, mainFrame: boolean }> = {}): string | undefined =>
    scopes.tokenFor({ tab: 7, host: 'hello.fixproto.orivon', top: 'https://hello.fixproto.orivon/', mainFrame: false, ...over })

  it('is given to a request of a tab in the scope to a host of the scheme, from a page of the scheme', () => {
    const { scopes } = table()
    const scope = scopes.open(site(), 7)
    expect(ask(scopes)).toBe(scope?.token)
    expect(ask(scopes, { host: 'fixproto.orivon', mainFrame: true, top: undefined })).toBe(scope?.token)
    expect(ask(scopes, { host: 'hello.fixproto.orivon', mainFrame: true, top: 'https://fixa.eth/' })).toBe(scope?.token)
  })

  it('is not given to a tab that is in no scope, or to a request with no tab', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    expect(ask(scopes, { tab: 8 })).toBeUndefined()
    expect(ask(scopes, { tab: undefined })).toBeUndefined()
  })

  it('is not given to a request for any other host: another scheme, a name, a host that only ends the same way', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    for (const host of ['hello.otherproto.orivon', 'fixa.eth', 'hello.fixproto.orivon.example.com', 'a.b.fixproto.orivon', 'fixproto.example.com', 'evilfixproto.orivon']) {
      expect(ask(scopes, { host })).toBeUndefined()
    }
  })

  it('is not given to a frame or a file of a page that is not a page of the scheme: a tab on another site does not take its frames in', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    expect(ask(scopes, { top: 'https://fixa.eth/' })).toBeUndefined()
    expect(ask(scopes, { top: undefined })).toBeUndefined()
    expect(ask(scopes, { top: 'not a url' })).toBeUndefined()
    expect(ask(scopes, { top: 'https://hello.otherproto.orivon/' })).toBeUndefined()
  })

  it('is not given once the scope has ended', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    scopes.endSite('https://fixa.eth')
    expect(ask(scopes)).toBeUndefined()
  })
})

describe('what a token and a handle stand for', () => {
  it('names the integration only for the live token of the scope whose handle and scheme are given', () => {
    const { scopes } = table()
    const scope = scopes.open(site(), 7)
    expect(scopes.principalOf(scope?.handle ?? '', 'fixproto', scope?.token)).toEqual({ origin: 'https://fixa.eth', declarationId: 'fix' })
    expect(scopes.principalOf(scope?.handle ?? '', 'fixproto', undefined)).toBeUndefined()
    expect(scopes.principalOf(scope?.handle ?? '', 'fixproto', 'token99999999999999999')).toBeUndefined()
    expect(scopes.principalOf(scope?.handle ?? '', 'otherproto', scope?.token)).toBeUndefined()
    expect(scopes.principalOf('s99999', 'fixproto', scope?.token)).toBeUndefined()
  })

  it('names nothing for a token that ended, nor for one of an earlier scope of the same site', () => {
    const { scopes } = table()
    const first = scopes.open(site(), 7)
    scopes.gone(7)
    expect(scopes.principalOf(first?.handle ?? '', 'fixproto', first?.token)).toBeUndefined()
    const second = scopes.open(site(), 8)
    expect(second?.token).not.toBe(first?.token)
    expect(scopes.principalOf(first?.handle ?? '', 'fixproto', first?.token)).toBeUndefined()
    expect(scopes.principalOf(second?.handle ?? '', 'fixproto', second?.token)).toBeDefined()
  })

  it('lists the live scopes, and finds the one a site has for a scheme', () => {
    const { scopes } = table()
    const scope = scopes.open(site(), 7)
    expect(scopes.live()).toEqual([scope])
    expect(scopes.forSite('https://fixa.eth', 'fixproto')).toBe(scope)
    expect(scopes.forSite('https://fixb.eth', 'fixproto')).toBeUndefined()
    expect(scopes.claimOf('fixproto')).toBe(scope)
    expect(scopes.claimOf('otherproto')).toBeUndefined()
  })
})

describe('the tabs of a scope', () => {
  it('keeps a tab that stays on pages of the scheme and drops one that commits any other page', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    scopes.open(site(), 8)
    scopes.navigated(7, 'https://other.fixproto.orivon/x')
    scopes.navigated(7, 'https://fixproto.orivon/hello')
    expect(scopes.scopeOfTab(7)).toBeDefined()
    scopes.navigated(8, 'https://example.com/')
    expect(scopes.scopeOfTab(8)).toBeUndefined()
    expect(scopes.scopeOfTab(7)).toBeDefined()
  })

  it('drops a tab that is gone, and ends the scope with its last tab, so the scheme is claimed no longer', () => {
    const { scopes, changes } = table()
    scopes.open(site(), 7)
    scopes.open(site(), 8)
    scopes.gone(7)
    expect(scopes.claims()).toHaveLength(1)
    scopes.navigated(8, 'https://fixa.eth/')
    expect(scopes.claims()).toEqual([])
    expect(changes).toEqual([1, 0])
  })

  it('takes a tab in only through a token that is live: a tab a scoped page opened joins its scope, and no tab joins an ended one', () => {
    const { scopes } = table()
    const scope = scopes.open(site(), 7)
    expect(scopes.join(scope?.token ?? '', 9)).toBe(true)
    expect(scopes.scopeOfTab(9)).toBe(scope)
    expect(scopes.join('token99999999999999999', 10)).toBe(false)
    scopes.gone(7)
    scopes.gone(9)
    expect(scopes.join(scope?.token ?? '', 11)).toBe(false)
  })
})

describe('the tabs a page opens', () => {
  it('joins the scope of the tab that opened it when it loads an address of the scheme, written or served, and no other address', () => {
    const { scopes } = table()
    const scope = scopes.open(site(), 7)
    scopes.opened(7, null, 8, 'fixproto://hello/a')
    scopes.opened(7, null, 9, 'https://other.fixproto.orivon/')
    scopes.opened(7, null, 10, 'https://example.com/')
    scopes.opened(7, null, 11, 'otherproto://hello')
    expect([8, 9, 10, 11].map((tab) => scopes.scopeOfTab(tab))).toEqual([scope, scope, undefined, undefined])
  })

  it('joins the scope of its site when a page of the site, in no scope itself, opens an address of the scheme', () => {
    const { scopes } = table()
    const scope = scopes.open(site(), 7)
    scopes.opened(3, 'https://fixa.eth', 8, 'fixproto://hello')
    scopes.opened(3, 'https://fixb.eth', 9, 'fixproto://hello')
    scopes.opened(3, null, 10, 'fixproto://hello')
    expect([8, 9, 10].map((tab) => scopes.scopeOfTab(tab))).toEqual([scope, undefined, undefined])
  })

  it('finds the scope of a site for an address by the scheme it is written in or served under, and for no other site', () => {
    const { scopes } = table()
    const scope = scopes.open(site(), 7)
    expect(scopes.forAddress('https://fixa.eth', 'fixproto://hello')).toBe(scope)
    expect(scopes.forAddress('https://fixa.eth', 'https://hello.fixproto.orivon/x')).toBe(scope)
    expect(scopes.forAddress('https://fixb.eth', 'fixproto://hello')).toBeUndefined()
    expect(scopes.forAddress('https://fixa.eth', 'otherproto://hello')).toBeUndefined()
    expect(scopes.forAddress(null, 'fixproto://hello')).toBeUndefined()
  })

  it('keeps a tab that shows a document with no address of its own', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    scopes.navigated(7, 'about:blank')
    expect(scopes.scopeOfTab(7)).toBeDefined()
  })
})

describe('the end of a scope', () => {
  it('ends with the last page of its site, and a site\'s other scopes are not touched', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    scopes.open(site({ origin: 'https://fixb.eth', scheme: 'otherproto', site: 'fixb.eth' }), 8)
    scopes.endSite('https://fixa.eth')
    expect(scopes.claims().map((claim) => claim.scheme)).toEqual(['otherproto'])
    expect(scopes.scopeOfTab(7)).toBeUndefined()
  })

  it('ends with the choice of one declaration being forgotten, and leaves the site\'s others', () => {
    const { scopes } = table()
    scopes.open(site(), 7)
    scopes.open(site({ declarationId: 'second', scheme: 'otherproto' }), 8)
    scopes.endDeclaration('https://fixa.eth', 'fix')
    expect(scopes.claims().map((claim) => claim.scheme)).toEqual(['otherproto'])
  })

  it('ends every scope at once, and tells the listeners once', () => {
    const { scopes, changes } = table()
    scopes.open(site(), 7)
    scopes.open(site({ scheme: 'otherproto', declarationId: 'o' }), 8)
    changes.length = 0
    scopes.endAll()
    expect(scopes.claims()).toEqual([])
    expect(changes).toEqual([0])
  })

  it('tells no listener of an end that ended nothing', () => {
    const { scopes, changes } = table()
    scopes.endSite('https://nobody.eth')
    scopes.gone(3)
    scopes.navigated(3, 'https://example.com/')
    expect(changes).toEqual([])
  })
})
