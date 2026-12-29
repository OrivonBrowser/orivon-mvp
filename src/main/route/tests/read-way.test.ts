import { afterEach, describe, expect, it } from 'vitest'
import { setLookupSessionSource, lookupSessionFor, lookupSessionsOver } from '../lookup-session.js'
import { keepingAs, readingAs, wayOfRead } from '../read-way.js'
import { setTabTunnelSource, tabChoiceShowing, tabKindShowing } from '../tab-tunnel.js'
import type { TabTunnelChoice } from '../tab-tunnel.js'

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'
const T = 't-0123456789abcdef'
const later = async (ms = 5): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }
const tabsShow = (choice: TabTunnelChoice | undefined): void => {
  setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: () => undefined, isInTab: () => false, kindShowing: () => choice === 'direct' ? undefined : choice, choiceShowing: () => choice })
}
afterEach(() => { setTabTunnelSource(undefined) })

describe('the way of a read', () => {
  it('is kept through what the read waits for, each its own when two run at once', async () => {
    const seen: Array<readonly [string, string | undefined]> = []
    const read = async (way: string): Promise<void> => {
      await readingAs(way, async () => {
        await later(1)
        seen.push([way, wayOfRead(SITE)])
        await Promise.all([later(1), later(3)])
        seen.push([way, wayOfRead(OTHER)])
      })
    }
    await Promise.all([read(T), read('own'), read('socks5')])
    expect(seen).toHaveLength(6)
    expect(seen.filter(([way, had]) => way !== had)).toEqual([])
    expect(wayOfRead(SITE)).toBeUndefined()
  })

  it('ends with the call, except that what it left running about its site stays in the tunnel', async () => {
    const left = async (way: string): Promise<Array<string | undefined>> => {
      let after: Promise<Array<string | undefined>> | undefined
      await readingAs(way, async () => { after = later(10).then(() => [wayOfRead(SITE), wayOfRead(OTHER)]) }, SITE)
      return await after!
    }
    expect(await left(T)).toEqual([T, undefined])
    expect(await left('own')).toEqual([undefined, undefined])
    await expect(readingAs(T, async () => { throw new Error('no') })).rejects.toThrow('no')
  })

  it('is kept by a download about the origins it is kept for, after the call that began it returned', async () => {
    let own = false
    const ways = keepingAs(T, (origin) => origin === SITE && !own, async () => { await later(5); const first = [wayOfRead(SITE), wayOfRead(OTHER)]; own = true; return [...first, wayOfRead(SITE)] })
    expect(await ways).toEqual([T, undefined, undefined])
  })

  it('changes nothing for a read no page asked for', async () => {
    tabsShow('socks5')
    expect(await readingAs(undefined, async () => tabKindShowing(SITE))).toBe('socks5')
    expect(keepingAs(undefined, () => true, () => tabKindShowing(SITE))).toBe('socks5')
  })
})

describe('what the tabs show, asked inside a read made for a page', () => {
  it('is that page\'s tunnel though a direct tab shows the site, and none for a direct page though a tab in a tunnel shows it', async () => {
    tabsShow('direct')
    expect(await readingAs(T, async () => [tabKindShowing(SITE), tabChoiceShowing(SITE)])).toEqual([T, T])
    expect(await readingAs('own', async () => [tabKindShowing(SITE), tabChoiceShowing(SITE)])).toEqual([undefined, 'direct'])
    tabsShow('socks5')
    expect(await readingAs(T, async () => [tabKindShowing(SITE), tabChoiceShowing(SITE)])).toEqual([T, T])
    expect(await readingAs('own', async () => [tabKindShowing(SITE), tabChoiceShowing(SITE)])).toEqual([undefined, undefined])
  })
})

describe('the session of a lookup', () => {
  const session = (name: string): never => ({ name }) as never
  const nameOf = async (asked: Promise<unknown>): Promise<string | undefined> => (await asked as { name: string } | undefined)?.name

  it('is the tunnel of the page that asks, the site\'s own for a direct page whatever tabs show, and what the tabs show for no page', async () => {
    let entry: string | undefined
    setLookupSessionSource(lookupSessionsOver({
      inTunnel: (origin, kind = tabKindShowing(origin)) => kind === undefined ? undefined : session(`tab ${kind}`),
      routed: async () => entry === undefined ? undefined : session(entry),
      temporary: () => session('temporary')
    }))
    tabsShow('socks5')
    expect(await nameOf(lookupSessionFor(SITE))).toBe('tab socks5')
    expect(await nameOf(lookupSessionFor(SITE, T))).toBe(`tab ${T}`)
    expect(await nameOf(lookupSessionFor(SITE, 'own'))).toBeUndefined()
    expect(await nameOf(readingAs('own', async () => await lookupSessionFor(SITE)))).toBeUndefined()
    expect(await nameOf(readingAs('own', async () => await lookupSessionFor(SITE, T)))).toBe(`tab ${T}`)
    entry = 'its own entry'
    expect(await nameOf(lookupSessionFor(SITE, 'own')), 'a site with a tunnel of its own keeps it').toBe('its own entry')
    tabsShow(undefined)
    entry = undefined
    expect(await nameOf(lookupSessionFor(SITE))).toBe('temporary')
  })
})
