// The page loads main has in flight: noted from the request main stamps (or the mount it asks the host for) to its end, bounded, and expiring when no end is ever reported. A mount that names a page is stamped only for one.
import { describe, expect, it, vi } from 'vitest'
import { LOAD_TTL_MS, MAX_LOAD_PAGES, MAX_LOAD_REQUESTS, MAX_PAGE_REQUESTS, createLoadsInFlight } from '../loads-in-flight.js'
import { createVerifierRequests } from '../verifier-requests.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'

const PAGE = 'https://hash.bzz.orivon'

describe('the loads in flight', () => {
  it('holds a page from its first request to the end of its last, on the route of the request alone', () => {
    const loads = createLoadsInFlight()
    expect(loads.has(PAGE, 'direct')).toBe(false)
    loads.begin('a', PAGE, 'direct')
    loads.begin('b', PAGE, 'direct')
    loads.begin('c', PAGE, 'nym')
    expect([loads.has(PAGE, 'direct'), loads.has(PAGE, 'nym'), loads.has(PAGE, 'socks5'), loads.has('https://other.bzz.orivon', 'direct')]).toEqual([true, true, false, false])
    loads.end('a')
    expect(loads.has(PAGE, 'direct')).toBe(true)
    loads.end('b')
    loads.end('b')
    expect(loads.has(PAGE, 'direct')).toBe(false)
    expect(loads.has(PAGE, 'nym')).toBe(true)
    loads.end('never began')
    expect(loads.reading()).toEqual({ pages: 1, requests: 1, refused: 0 })
  })

  it('counts a request once, whatever number of times it is noted', () => {
    const loads = createLoadsInFlight()
    loads.begin('a', PAGE, 'direct')
    loads.begin('a', PAGE, 'direct')
    loads.end('a')
    expect(loads.has(PAGE, 'direct')).toBe(false)
  })

  it('lets a page go when no end was ever reported, after the time a count may outlive its request', () => {
    let now = 1_000
    const loads = createLoadsInFlight(() => now)
    loads.begin('a', PAGE, 'direct')
    now += LOAD_TTL_MS - 1
    expect(loads.has(PAGE, 'direct')).toBe(true)
    loads.begin('b', PAGE, 'direct')
    now += LOAD_TTL_MS - 1
    expect(loads.has(PAGE, 'direct')).toBe(true)
    now += 2
    expect(loads.has(PAGE, 'direct')).toBe(false)
  })

  it('notes no page past what it holds, says so once with counts, and takes none out to make room', () => {
    const lines: string[] = []
    const loads = createLoadsInFlight(() => 5, (line) => { lines.push(line) })
    for (let at = 0; at < MAX_LOAD_PAGES; at++) loads.begin(`r${String(at)}`, `https://p${String(at)}.bzz.orivon`, 'direct')
    loads.begin('late', 'https://late.bzz.orivon', 'direct')
    loads.begin('later', 'https://later.bzz.orivon', 'direct')
    expect(loads.has('https://late.bzz.orivon', 'direct')).toBe(false)
    expect(loads.has('https://p0.bzz.orivon', 'direct')).toBe(true)
    expect(loads.reading().refused).toBe(2)
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('late')
    loads.end('r0')
    loads.begin('now there is room', 'https://late.bzz.orivon', 'direct')
    expect(loads.has('https://late.bzz.orivon', 'direct')).toBe(true)
  })

  it('ends the oldest request of the page that holds the most past what it holds in all, which only takes a permission away', () => {
    const loads = createLoadsInFlight()
    // The requests are spread over pages, so none holds more than a page may.
    for (let at = 0; at <= MAX_LOAD_REQUESTS; at++) loads.begin(`r${String(at)}`, at === 0 ? PAGE : `https://other${String(at % 64)}.bzz.orivon`, 'direct')
    expect(loads.reading().requests).toBe(MAX_LOAD_REQUESTS)
    // The page with one request is the oldest of all and keeps it; the oldest request of the first page that held the most went.
    expect(loads.has(PAGE, 'direct')).toBe(true)
    loads.end('r1')
    expect(loads.reading().requests).toBe(MAX_LOAD_REQUESTS)
    loads.end('r65')
    expect(loads.reading().requests).toBe(MAX_LOAD_REQUESTS - 1)
    expect(loads.has('https://other1.bzz.orivon', 'direct')).toBe(true)
  })

  it('never ends the only request of a page to make room for a page past the total, whichever is the oldest: the pages that hold the most pay', () => {
    const loads = createLoadsInFlight()
    loads.begin('victim', PAGE, 'direct')
    // Thirty-one pages at their room and a last one short of it fill the rest of the total.
    for (let page = 0; page < 31; page++) for (let at = 0; at < MAX_PAGE_REQUESTS; at++) loads.begin(`p${String(page)}-${String(at)}`, `https://busy${String(page)}.bzz.orivon`, 'direct')
    for (let at = 0; at < MAX_PAGE_REQUESTS - 1; at++) loads.begin(`q${String(at)}`, 'https://last.bzz.orivon', 'direct')
    expect(loads.reading().requests).toBe(MAX_LOAD_REQUESTS)
    loads.begin('late', 'https://late.bzz.orivon', 'direct')
    expect(loads.reading().requests).toBe(MAX_LOAD_REQUESTS)
    expect(loads.has(PAGE, 'direct')).toBe(true)
    expect(loads.has('https://late.bzz.orivon', 'direct')).toBe(true)
    // The first of the full pages gave its oldest request up, and no other page gave one.
    loads.end('p0-0')
    expect(loads.reading().requests).toBe(MAX_LOAD_REQUESTS)
    loads.end('p0-1')
    loads.end('p1-0')
    expect(loads.reading().requests).toBe(MAX_LOAD_REQUESTS - 2)
  })

  it('never ends another page\'s request to make room for one page\'s: past its own room a page lets its oldest go', () => {
    const loads = createLoadsInFlight()
    loads.begin('victim', PAGE, 'direct')
    const busy = 'https://busy.bzz.orivon'
    for (let at = 0; at <= MAX_LOAD_REQUESTS; at++) loads.begin(`busy${String(at)}`, busy, 'direct')
    expect(loads.has(PAGE, 'direct')).toBe(true)
    expect(loads.reading().requests).toBe(MAX_PAGE_REQUESTS + 1)
    // The newest requests of the busy page are the ones held: the first of them ended with no effect, and the last still holds the page.
    loads.end('busy0')
    expect(loads.has(busy, 'direct')).toBe(true)
    loads.end(`busy${String(MAX_LOAD_REQUESTS)}`)
    expect(loads.reading().requests).toBe(MAX_PAGE_REQUESTS)
    for (let at = MAX_LOAD_REQUESTS - MAX_PAGE_REQUESTS + 1; at < MAX_LOAD_REQUESTS; at++) loads.end(`busy${String(at)}`)
    expect(loads.has(busy, 'direct')).toBe(false)
    expect(loads.has(PAGE, 'direct')).toBe(true)
  })

  it('does not take the end of a request that outlived its page to be the end of a newer request of the page held under the same key', () => {
    let now = 1_000
    const loads = createLoadsInFlight(() => now)
    loads.begin('old', PAGE, 'direct')
    now += LOAD_TTL_MS + 1
    // The page expired with no end reported, and is let go on being asked about, or on the next request for it.
    expect(loads.has(PAGE, 'direct')).toBe(false)
    loads.begin('new', PAGE, 'direct')
    loads.end('old')
    expect(loads.has(PAGE, 'direct')).toBe(true)
    now += LOAD_TTL_MS + 1
    loads.begin('newer', PAGE, 'direct')
    loads.end('new')
    expect(loads.has(PAGE, 'direct')).toBe(true)
    loads.end('newer')
    expect(loads.has(PAGE, 'direct')).toBe(false)
    expect(loads.reading()).toEqual({ pages: 0, requests: 0, refused: 0 })
  })
})

describe('a mount main asks the host for', () => {
  const SALT = 'ab'.repeat(32)
  function requestsOver (loads: ReturnType<typeof createLoadsInFlight>, during: () => void) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => { during(); return { ok: false, reason: 'not-found' } })
    return createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {}, partitionSalt: () => SALT, loads })
  }

  it('is a load in flight from the ask to the reply, for the origin it names or the partition it is made for, and ends when the host fails', async () => {
    const loads = createLoadsInFlight()
    const seen: boolean[] = []
    const requests = requestsOver(loads, () => { seen.push(loads.has('https://hash.bzz.orivon', 'direct'), loads.has('https://caller.example', 'direct')) })
    await requests.verifierContentAddress('https://hash.bzz.orivon').catch(() => undefined)
    await requests.verifierContentAddress('https://hash.bzz.orivon', 'https://caller.example').catch(() => undefined)
    expect(seen).toEqual([true, false, false, true])
    expect(loads.reading().requests).toBe(0)
  })
})
