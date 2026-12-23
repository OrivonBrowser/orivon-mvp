// The embed session of a website is kept under the identity its embedder leaves by, and left alone while that is the shared one it is made under.

import { describe, expect, it, vi } from 'vitest'
import { createGuestRoutes } from '../guest-routes.js'
import { profileOrigin, SHARED_ORIGIN } from '../profile-identity.js'

const SITE = 'https://news.example'
const TUNNEL = profileOrigin('t-0123456789abcdef')
const OTHER = profileOrigin('socks5')

function setup () {
  let identity: string | undefined = SHARED_ORIGIN
  let app = false
  const session = {}
  const page = { reload: vi.fn(), close: vi.fn() }
  const point = vi.fn(async (_identity: string | undefined, _session: object) => {})
  const guests = createGuestRoutes<object>({ identityOf: () => identity, isApp: () => app, point, pagesIn: () => [page] })
  return {
    guests,
    page,
    point,
    follow: async () => { await guests.follow(SITE, session) },
    asked: () => point.mock.calls.map(([to]) => to),
    set: (next: string | undefined) => { identity = next },
    install: () => { app = true }
  }
}

const settled = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

describe('the embed session of a website', () => {
  it('is left as it was made while the website follows the browser, and for an installed app', async () => {
    const t = setup()
    await t.follow()
    t.guests.moved()
    t.install()
    t.set(TUNNEL)
    await t.follow()
    t.guests.moved()
    await settled()
    expect(t.point).not.toHaveBeenCalled()
  })

  it('is under the website\'s identity before a request goes, and is moved once for many requests', async () => {
    const t = setup()
    t.set(TUNNEL)
    let done!: () => void
    t.point.mockImplementationOnce(async () => { await new Promise<void>((resolve) => { done = resolve }) })
    const passed: number[] = []
    const requests = [t.follow().then(() => { passed.push(1) }), t.follow().then(() => { passed.push(2) })]
    await settled()
    expect(passed, 'a request waits').toEqual([])
    done()
    await Promise.all(requests)
    expect(t.asked()).toEqual([TUNNEL])
  })

  it('is moved with its pages when the website\'s way changes, from one tunnel to another and back to the browser\'s', async () => {
    const t = setup()
    t.set(TUNNEL)
    await t.follow()
    t.set(OTHER)
    t.guests.moved()
    await settled()
    t.set(SHARED_ORIGIN)
    t.guests.moved()
    await settled()
    t.guests.moved()
    await settled()
    expect(t.asked()).toEqual([TUNNEL, OTHER, SHARED_ORIGIN])
    expect(t.page.reload).toHaveBeenCalledTimes(2)
    expect(t.page.close).not.toHaveBeenCalled()
  })

  it('goes under none where no way can be chosen, and its pages are closed', async () => {
    const t = setup()
    await t.follow()
    t.set(undefined)
    t.guests.moved()
    await settled()
    expect(t.asked()).toEqual([undefined])
    expect(t.page.close).toHaveBeenCalledTimes(1)
    expect(t.page.reload).not.toHaveBeenCalled()
  })

  it('refuses the request when it could not be moved, and tries again for the next', async () => {
    const t = setup()
    t.set(TUNNEL)
    t.point.mockRejectedValueOnce(new Error('no front'))
    await expect(t.follow()).rejects.toThrow('no front')
    await t.follow()
    expect(t.asked()).toEqual([TUNNEL, TUNNEL])
  })
})
