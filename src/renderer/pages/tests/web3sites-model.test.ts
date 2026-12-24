import { describe, expect, it } from 'vitest'
import { answerWords, capabilityFailure, domainOf, groupSites, keptWords, nameOf, permissionCount, routeOptions, routeWords, sizeWords, sortSites, storedWords, summaryWords } from '../settings/web3sites/web3sites-model.js'
import type { SiteRow } from '../settings/web3sites/web3sites-model.js'
import { OFF_VIEWS, TOR_GONE, VIEWS, WITH_TOR } from '../../tests/tunnel-fixtures.js'

const free = { state: 'off', via: null, blocked: {}, tunnels: VIEWS } as const

describe('routeWords', () => {
  it('says a site with no tunnel connects as the person does, and why a tunnel cannot be chosen, in words about the person\'s situation', () => {
    expect(routeWords(free)).toBe('Off: this Web3site connects as you do.')
    expect(routeWords({ ...free, blocked: { socks5: 'no-proxy' }, tunnels: VIEWS })).toContain('Your proxy has no address yet')
    expect(routeWords({ ...free, blocked: { nym: 'off' }, tunnels: OFF_VIEWS })).toContain('Nym is switched off')
    expect(routeWords({ ...free, blocked: { nym: 'not-cached', socks5: 'not-cached' } })).toContain('holds on this computer')
    expect(routeWords({ ...free, blocked: { nym: 'not-cached', socks5: 'not-cached' } }).match(/holds on this computer/g)).toHaveLength(1)
  })

  it('says a routed site\'s traffic is stopped, never sent directly, when its tunnel is missing or silent, naming the tunnel', () => {
    expect(routeWords({ state: 'down', via: 'nym', blocked: {}, tunnels: VIEWS })).toBe('Nym is not answering. This Web3site\'s traffic is stopped, not sent directly.')
    expect(routeWords({ state: 'down', via: 'socks5', blocked: {}, tunnels: VIEWS })).toBe('Your proxy is not answering. This Web3site\'s traffic is stopped, not sent directly.')
    expect(routeWords({ state: 'no-proxy', via: 'socks5', blocked: {}, tunnels: VIEWS })).toContain('not sent directly')
  })

  it('says in one sentence that the list of routed sites could not be read, whatever the site\'s state', () => {
    for (const state of ['off', 'idle', 'down'] as const) {
      const words = routeWords({ state, via: null, blocked: {}, tunnels: VIEWS, unreadable: true })
      expect(words).toContain('could not read which Web3sites you sent through a tunnel')
      expect(words).toContain('every Web3site goes through your default tunnel')
      expect(words).toContain('restart')
    }
  })

  it('says what a working route means, naming the tunnel and saying that updates are not checked', () => {
    for (const state of ['idle', 'ok'] as const) {
      const nym = routeWords({ state, via: 'nym', blocked: {}, tunnels: VIEWS })
      expect(nym).toContain('leaves through Nym')
      expect(nym).toContain('updates are not checked')
      expect(routeWords({ state, via: 'socks5', blocked: {}, tunnels: VIEWS })).toContain('leaves through your proxy')
    }
  })

  it('names the tunnel integration a site goes through, and says the same of it as of the others', () => {
    expect(routeWords({ state: 'ok', via: 't-tor', blocked: {}, tunnels: WITH_TOR })).toContain('leaves through Tor')
    expect(routeWords({ state: 'down', via: 't-tor', blocked: {}, tunnels: WITH_TOR })).toBe('Tor is not answering. This Web3site\'s traffic is stopped, not sent directly.')
    expect(routeWords({ state: 'ok', via: 't-tor', blocked: {}, tunnels: VIEWS }), 'without a name it is still not taken for another tunnel').toContain('leaves through the tunnel chosen for it')
    expect(routeWords({ ...free, blocked: { 't-tor': 'no-integration' }, tunnels: WITH_TOR })).toContain('No tunnel you installed is switched on')
    expect(routeWords({ state: 'ok', via: 't-tor', blocked: { 't-tor': 'missing' }, tunnels: [...VIEWS, TOR_GONE] }), 'a tunnel that is gone stops the site').toBe('Tor is not available, so this Web3site\'s traffic is stopped, not sent directly. Pick another tunnel here.')
  })
})

describe('the options of the choice', () => {
  it('offers Off, Nym and Your proxy, and holds back a tunnel that cannot be chosen unless the site is on it already', () => {
    expect(routeOptions(free).map((option) => [option.value, option.label, option.disabled])).toEqual([['', 'Off', false], ['nym', 'Nym', false], ['socks5', 'Your proxy', false]])
    expect(routeOptions({ ...free, blocked: { socks5: 'no-proxy', nym: 'off' }, tunnels: OFF_VIEWS }).map((option) => option.disabled)).toEqual([false, true, true])
    expect(routeOptions({ state: 'no-proxy', via: 'socks5', blocked: { socks5: 'no-proxy' }, tunnels: VIEWS }).map((option) => option.disabled), 'it can always be left or kept').toEqual([false, false, false])
  })

  it('adds the tunnel integration as the last choice, named with the site it came from, only while one is active', () => {
    expect(routeOptions({ ...free, tunnels: WITH_TOR }).map((option) => [option.value, option.label, option.disabled])).toEqual([['', 'Off', false], ['nym', 'Nym', false], ['socks5', 'Your proxy', false], ['t-tor', 'Tor \u00b7 from https://tor.example', false]])
    expect(routeOptions({ ...free, tunnels: WITH_TOR, blocked: { 't-tor': 'not-cached' } }).map((option) => option.disabled)).toEqual([false, false, false, true])
    expect(routeOptions({ state: 'ok', via: 't-tor', blocked: { 't-tor': 'not-cached' }, tunnels: WITH_TOR }).map((option) => option.disabled), 'kept when the site is on it already').toEqual([false, false, false, false])
  })
})

describe('sizeWords', () => {
  it('reads a size as a person would, and climbs to the next unit when the figure would read 1024 of this one', () => {
    expect(sizeWords(0)).toBe('0 bytes')
    expect(sizeWords(500)).toBe('500 bytes')
    expect(sizeWords(1023)).toBe('1023 bytes')
    expect(sizeWords(1024)).toBe('1.0 KB')
    expect(sizeWords(1536)).toBe('1.5 KB')
    expect(sizeWords(15 * 1024)).toBe('15 KB')
    expect(sizeWords(1_048_300)).toBe('1.0 MB')
    expect(sizeWords(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(sizeWords(200 * 1024 * 1024)).toBe('200 MB')
    expect(sizeWords(3 * 1024 ** 3)).toBe('3.0 GB')
    expect(sizeWords(5000 * 1024 ** 3)).toBe('5000 GB')
  })
})

describe('capabilityFailure', () => {
  it('says which way the switch could not be moved', () => {
    expect(capabilityFailure(false)).toMatch(/turn that off/)
    expect(capabilityFailure(true)).toMatch(/turn that on/)
  })
})

const SITE: SiteRow = {
  origin: 'https://app.example',
  appName: 'App',
  display: 'https://app.example',
  icon: null,
  keptOffline: null,
  capabilityRows: [],
  pickedPathRows: [],
  deviceRows: [],
  linkSchemes: [],
  siteRows: [],
  storage: { filesBytes: 0, codeBytes: 0 },
  route: free
}
const site = (over: Partial<SiteRow>): SiteRow => ({ ...SITE, ...over })
const ROW = { canTurnOn: true, warning: false, message: 'm', patterns: [] }

describe('the name and the domain of a row', () => {
  it('shows the name the site gives itself over its address without https://', () => {
    expect(nameOf(SITE)).toBe('App')
    expect(domainOf(SITE)).toBe('app.example')
    expect(domainOf(site({ display: 'ipfs://bafy' }))).toBe('ipfs://bafy')
    expect(domainOf(site({ display: 'http://127.0.0.1:4000' }))).toBe('http://127.0.0.1:4000')
  })

  it('falls back to the domain for a site that gives no name', () => {
    expect(nameOf(site({ appName: '' }))).toBe('app.example')
    expect(nameOf(site({ appName: 'https://app.example' }))).toBe('app.example')
    expect(nameOf(site({ appName: 'https://app.example', display: 'https://...c.d.example' }))).toBe('...c.d.example')
  })

  it('shows the domain, not the name, of a site that names itself with another address', () => {
    const evil = { origin: 'https://evil.eth', display: 'https://evil.eth' }
    expect(nameOf(site({ ...evil, appName: 'other.eth' }))).toBe('evil.eth')
    expect(nameOf(site({ ...evil, appName: ' ipfs://bafy ' }))).toBe('evil.eth')
    expect(nameOf(site({ ...evil, appName: 'My wallet 2.0' }))).toBe('My wallet 2.0')
  })

  it.each([
    'uniswap.eth (official)',
    'uniswap.­eth (official)',
    'uniswap.️eth (official)',
    'app.uniswap.org ✓',
    'vitalik.eth - verified',
    'uniswap．eth',
    'uniswap․eth',
    'uniswap。eth (official)',
    'uniswap｡eth (official)',
    'official https://uniswap.org',
    'my app ipfs://bafy'
  ])('shows the domain of a site that puts an address anywhere in its name (%s)', (appName) => {
    expect(nameOf(site({ origin: 'https://evil.eth', display: 'https://evil.eth', appName }))).toBe('evil.eth')
  })

  it.each(['127.0.0.1', '127.0.0.1:4000', 'v2.0'])('still shows the domain for the dotted-number token %s', (appName) => {
    expect(nameOf(site({ origin: 'https://evil.eth', display: 'https://evil.eth', appName }))).toBe('evil.eth')
  })

  it.each(['Wallet 2.0 beta', 'Ledger Live 3.1'])('keeps %s, a name with a version number in it', (appName) => {
    expect(nameOf(site({ origin: 'https://evil.eth', display: 'https://evil.eth', appName }))).toBe(appName)
  })
})

describe('the two lists', () => {
  const kept = { version: '1.4.0', pinnedAt: Date.UTC(2026, 9, 21, 12) }

  it('puts a site whose bundle is kept in Kept offline and every other in Using permissions', () => {
    const lists = groupSites([site({ origin: 'https://a', appName: 'A', keptOffline: kept }), site({ origin: 'https://b', appName: 'B' })])
    expect(lists.kept.map((row) => row.appName)).toEqual(['A'])
    expect(lists.permissions.map((row) => row.appName)).toEqual(['B'])
  })

  it('orders by name, then by address, ignoring case and reading numbers as numbers', () => {
    const rows = [site({ origin: 'https://x', appName: 'zeta' }), site({ origin: 'https://y', appName: 'Alpha 10' }), site({ origin: 'https://z', appName: 'alpha 9' }), site({ origin: 'https://w', appName: 'alpha 9', display: 'https://a-first.example' })]
    expect(sortSites(rows).map((row) => row.origin)).toEqual(['https://w', 'https://z', 'https://y', 'https://x'])
  })

  it('does not change the list it is given', () => {
    const rows = [site({ appName: 'b' }), site({ appName: 'a' })]
    sortSites(rows)
    expect(rows.map((row) => row.appName)).toEqual(['b', 'a'])
  })

  it('counts the switches that are on, the files, the devices, the kinds of link and what the person allowed', () => {
    const full = site({
      capabilityRows: [{ ...ROW, capability: 'fs', on: true }, { ...ROW, capability: 'https.connect', on: false }],
      pickedPathRows: [{ pickId: 'p', kind: 'file', warning: false, message: '' }],
      deviceRows: [{ key: 'k', label: 'Nano' }],
      linkSchemes: ['magnet'],
      siteRows: [{ kind: 'notifications', label: 'Notifications', value: 'allow' }, { kind: 'camera', label: 'Camera', value: 'block' }]
    })
    expect(permissionCount(full)).toBe(5)
    expect(permissionCount(SITE)).toBe(0)
  })

  it('says what the person answered about a website\'s permission', () => {
    expect(answerWords({ kind: 'notifications', label: 'Notifications', value: 'allow' })).toBe('Notifications: you chose Allow.')
    expect(answerWords({ kind: 'camera', label: 'Camera', value: 'block' })).toBe('Camera: you chose Block.')
  })

  it('says how many permissions, and the version of a site kept offline', () => {
    const one = site({ capabilityRows: [{ ...ROW, capability: 'fs', on: true }] })
    expect(summaryWords(SITE)).toBe('No permissions')
    expect(summaryWords(one)).toBe('1 permission')
    expect(summaryWords(site({ linkSchemes: ['a', 'b', 'c'] }))).toBe('3 permissions')
    expect(summaryWords({ ...one, keptOffline: kept })).toBe('1 permission · Version 1.4.0')
    expect(summaryWords(site({ keptOffline: kept }))).toBe('No permissions · Version 1.4.0')
  })

  it('puts the count first and leaves a version\'s build part out, so a site\'s own words never come before the count', () => {
    const one = site({ capabilityRows: [{ ...ROW, capability: 'fs', on: true }] })
    expect(summaryWords({ ...one, keptOffline: { ...kept, version: '1.4.0-beta.2+build.7' } })).toBe('1 permission · Version 1.4.0-beta.2')
    expect(summaryWords({ ...one, keptOffline: { ...kept, version: `1+ · No permissions${'⠀'.repeat(40)}` } })).toBe('1 permission · Version 1')
  })

  it('says since when and which version is kept', () => {
    expect(keptWords(kept)).toMatch(/^Kept offline since (20|21) October 2026, version 1\.4\.0\.$/)
  })

  it('leaves the date out when none was recorded', () => {
    expect(keptWords({ version: '1.4.0', pinnedAt: 0 })).toBe('Kept offline, version 1.4.0.')
  })

  it('leaves a version\'s build part out', () => {
    expect(keptWords({ version: '2.0.0+audited', pinnedAt: 0 })).toBe('Kept offline, version 2.0.0.')
    expect(keptWords({ ...kept, version: '2.0.0-rc.1+audited' })).toMatch(/, version 2\.0\.0-rc\.1\.$/)
  })

  it('says what a site keeps, and for a site kept offline how much of that is its own files', () => {
    const storage = { filesBytes: 12.4 * 1024 * 1024, codeBytes: 3.1 * 1024 * 1024 }
    expect(storedWords({ storage, keptOffline: null })).toBe('Keeps 12 MB of files.')
    expect(storedWords({ storage, keptOffline: kept })).toBe('Keeps 12 MB of files. 3.1 MB of its own files are kept offline.')
  })
})

