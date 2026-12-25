import { EventEmitter } from 'node:events'
import type { Cookie, Session } from 'electron'
import { describe, expect, it } from 'vitest'
import { installSharedCookieGuard, isSharedCookie, withoutCookieHeader } from '../shared-cookies.js'

const cookie = (domain: string, over: Partial<Cookie> = {}): Cookie => ({ name: 'n', value: 'v', domain, path: '/', sameSite: 'lax', ...over })

describe('which cookie every content site would be sent', () => {
  it('is one set for a whole scheme of addresses, or for all of them', () => {
    for (const domain of ['.ipfs.orivon', '.ipns.orivon', '.bzz.orivon', '.orivon']) expect(isSharedCookie(cookie(domain))).toBe(true)
  })

  it('is not one a single site keeps, for itself or for its own subdomains, nor one of another site', () => {
    for (const domain of ['abc.ipfs.orivon', '.abc.ipfs.orivon', '.vitalik.eth', '.shop.example', 'shop.example', '.notorivon', '.orivon.example']) expect(isSharedCookie(cookie(domain))).toBe(false)
  })
})

describe('what a request to the verifier carries', () => {
  it('has no Cookie header in any spelling, and every other header as it was', () => {
    expect(withoutCookieHeader({ Cookie: 'a=1', cookie: 'b=2', Accept: '*/*' })).toEqual({ Accept: '*/*' })
  })
})

describe('the cookies of a session that loads content sites', () => {
  function fakeSession (kept: Cookie[]): { session: Session, removed: string[], cookies: EventEmitter } {
    const removed: string[] = []
    const cookies = Object.assign(new EventEmitter(), {
      get: async () => kept,
      remove: async (url: string, name: string) => { removed.push(`${url} ${name}`) }
    })
    return { session: { cookies } as unknown as Session, removed, cookies }
  }

  it('loses a shared cookie as it is set, and keeps every other', () => {
    const { session, removed, cookies } = fakeSession([])
    installSharedCookieGuard(session)
    cookies.emit('changed', {}, cookie('.ipfs.orivon', { name: 'wide', path: '/a' }), 'explicit', false)
    cookies.emit('changed', {}, cookie('abc.ipfs.orivon', { name: 'own' }), 'explicit', false)
    cookies.emit('changed', {}, cookie('.ipfs.orivon', { name: 'gone' }), 'explicit', true)
    expect(removed).toEqual(['https://ipfs.orivon/a wide'])
  })

  it('loses the shared cookies it already kept', async () => {
    const { session, removed } = fakeSession([cookie('.bzz.orivon', { name: 'old' }), cookie('.shop.example', { name: 'other' })])
    installSharedCookieGuard(session)
    await new Promise((resolve) => setImmediate(resolve))
    expect(removed).toEqual(['https://bzz.orivon/ old'])
  })
})
