// No site's activity makes the sender forget a space another site kept data under: a keep is counted for the top-level site it was handed for, a site past its share is refused and nothing is
// let go of, and the count holds across a restart without the ledger naming a site.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { fileLedger } from '../forget-ledger.js'
import { MAX_KEPT, MAX_KEPT_TOTAL, MAX_LEDGER_PRINCIPALS, MAX_OWED, createForgetSender } from '../forget-sender.js'

const IPFS = 'integration:orivon.ipfs' as Principal
const SWARM = 'integration:orivon.swarm' as Principal
const dirs: string[] = []
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-forget-sites-')); dirs.push(dir); return join(dir, 'handed-spaces.json') }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const stamp = (at: number): string => at.toString(36).padStart(43, '0')
const refused = expect.objectContaining({ code: 'unavailable' })

describe('the keeps of one site', () => {
  it('are refused past the site\'s share, and an earlier site\'s Delete still reaches both integrations after a page framed 4,097 of its own subdomains', () => {
    const sender = createForgetSender()
    for (const principal of [IPFS, SWARM]) sender.handed(principal, stamp(0), { keeping: true, site: 'earlier.example' })
    // A page that frames MAX_KEPT + 1 of its own subdomains, each keeping through both: its stamps are its own site's, so the last of them is refused.
    for (let at = 1; at <= MAX_KEPT; at++) for (const principal of [IPFS, SWARM]) sender.handed(principal, stamp(at), { keeping: true, site: 'page.example' })
    for (const principal of [IPFS, SWARM]) expect(() => { sender.handed(principal, stamp(MAX_KEPT + 1), { keeping: true, site: 'page.example' }) }).toThrow(refused)
    const heard: Record<string, string[]> = { ipfs: [], swarm: [] }
    sender.attach(IPFS, (spaces) => { heard['ipfs']?.push(...spaces); return true })
    sender.attach(SWARM, (spaces) => { heard['swarm']?.push(...spaces); return true })
    sender.retired([stamp(0)])
    expect(heard).toEqual({ ipfs: [stamp(0)], swarm: [stamp(0)] })
    // Nothing the page kept was let go of for the refused stamp: the first and the last of them are told, and the refused one never was.
    sender.retired([stamp(1), stamp(MAX_KEPT), stamp(MAX_KEPT + 1)])
    expect(heard['ipfs']).toEqual([stamp(0), stamp(1), stamp(MAX_KEPT)])
    expect(heard['swarm']).toEqual([stamp(0), stamp(1), stamp(MAX_KEPT)])
  })

  it('leave room again for the site once Delete retires some, and another site is never refused for the first one\'s count', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_KEPT; at++) sender.handed(IPFS, stamp(at), { keeping: true, site: 'full.example' })
    expect(() => { sender.handed(IPFS, stamp(MAX_KEPT), { keeping: true, site: 'full.example' }) }).toThrow(refused)
    sender.handed(IPFS, stamp(MAX_KEPT + 1), { keeping: true, site: 'other.example' })
    sender.retired([stamp(0)])
    sender.handed(IPFS, stamp(MAX_KEPT), { keeping: true, site: 'full.example' })
  })

  it('refuse nothing already kept: the same stamp handed again, and a read of it, are no new keep', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_KEPT; at++) sender.handed(IPFS, stamp(at), { keeping: true, site: 'full.example' })
    sender.handed(IPFS, stamp(0), { keeping: true, site: 'full.example' })
    sender.handed(IPFS, stamp(1), { site: 'full.example' })
    const heard: string[] = []
    sender.attach(IPFS, (spaces) => { heard.push(...spaces); return true })
    sender.retired([stamp(1)])
    expect(heard).toEqual([stamp(1)])
  })

  it('leave nothing recorded when refused: the stamp was never handed, so a Delete has nothing to tell', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_KEPT; at++) sender.handed(IPFS, stamp(at), { keeping: true, site: 'full.example' })
    expect(() => { sender.handed(IPFS, stamp(MAX_KEPT), { keeping: true, site: 'full.example' }) }).toThrow(refused)
    expect(sender.owes(stamp(MAX_KEPT))).toBe(false)
    const heard: string[] = []
    sender.attach(IPFS, (spaces) => { heard.push(...spaces); return true })
    sender.retired([stamp(MAX_KEPT)])
    expect(heard).toEqual([])
  })

  it('are refused past what one integration may hold for every site together, and no site\'s count lets go of another\'s', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_KEPT_TOTAL; at++) sender.handed(IPFS, stamp(at), { keeping: true, site: `site-${String(Math.floor(at / MAX_KEPT))}.example` })
    expect(() => { sender.handed(IPFS, stamp(MAX_KEPT_TOTAL), { keeping: true, site: 'late.example' }) }).toThrow(refused)
    // The one integration's refusal is its own: another integration still holds the site's keep.
    sender.handed(SWARM, stamp(MAX_KEPT_TOTAL), { keeping: true, site: 'late.example' })
    const heard: string[] = []
    sender.attach(IPFS, (spaces) => { heard.push(...spaces); return true })
    sender.retiredAll()
    expect(heard).toHaveLength(MAX_KEPT_TOTAL)
  })

  it('are all owed to a host that is not running when everything is retired at once', () => {
    const sender = createForgetSender()
    for (let at = 0; at < MAX_KEPT_TOTAL; at++) sender.handed(IPFS, stamp(at), { keeping: true, site: `site-${String(Math.floor(at / MAX_KEPT))}.example` })
    sender.retiredAll()
    expect(MAX_OWED).toBeGreaterThanOrEqual(MAX_KEPT_TOTAL)
    const heard: string[] = []
    sender.attach(IPFS, (spaces) => { heard.push(...spaces); return true })
    expect(heard).toHaveLength(MAX_KEPT_TOTAL)
  })
})

describe('the integrations the sender holds', () => {
  it('never lets go of one that holds a keep: the one that only read goes first, and when none is left a new integration\'s keep is refused', () => {
    const sender = createForgetSender()
    sender.handed('integration:keeper' as Principal, stamp(0), { keeping: true, site: 'a.example' })
    sender.handed('integration:reader' as Principal, stamp(1))
    for (let at = 2; at < MAX_LEDGER_PRINCIPALS; at++) sender.handed(`integration:k${String(at)}` as Principal, stamp(at), { keeping: true, site: 'a.example' })
    // Full: the integration that only read gives its place to a new one that keeps.
    sender.handed('integration:late' as Principal, stamp(MAX_LEDGER_PRINCIPALS), { keeping: true, site: 'a.example' })
    // Every integration holds a keep now: another is refused, and one that only reads is not remembered.
    expect(() => { sender.handed('integration:later' as Principal, stamp(MAX_LEDGER_PRINCIPALS + 1), { keeping: true, site: 'a.example' }) }).toThrow(refused)
    sender.handed('integration:reading' as Principal, stamp(MAX_LEDGER_PRINCIPALS + 2))
    const heard: Array<readonly [string, readonly string[]]> = []
    for (const principal of ['integration:keeper', 'integration:reader', 'integration:late', 'integration:later', 'integration:reading']) sender.attach(principal as Principal, (spaces) => { heard.push([principal, [...spaces]]); return true })
    sender.retired([stamp(0), stamp(1), stamp(MAX_LEDGER_PRINCIPALS), stamp(MAX_LEDGER_PRINCIPALS + 1), stamp(MAX_LEDGER_PRINCIPALS + 2)])
    expect(heard).toEqual([['integration:keeper', [stamp(0)]], ['integration:late', [stamp(MAX_LEDGER_PRINCIPALS)]]])
  })
})

describe('the count of a site\'s keeps across a restart', () => {
  it('holds: a site at its share in an earlier run is refused in the next, and the file names no site', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    for (let at = 0; at < MAX_KEPT; at++) first.handed(IPFS, stamp(at), { keeping: true, site: 'secret-site.example' })
    first.handed(IPFS, stamp(MAX_KEPT), { keeping: true, site: 'other.example' })
    const second = createForgetSender(fileLedger(path))
    expect(() => { second.handed(IPFS, stamp(MAX_KEPT + 1), { keeping: true, site: 'secret-site.example' }) }).toThrow(refused)
    second.handed(IPFS, stamp(MAX_KEPT + 1), { keeping: true, site: 'other.example' })
    expect(readFileSync(path, 'utf8')).not.toContain('example')
    const heard: string[] = []
    second.attach(IPFS, (spaces) => { heard.push(...spaces); return true })
    second.retired([stamp(0), stamp(MAX_KEPT), stamp(MAX_KEPT + 1)])
    expect(heard).toEqual([stamp(0), stamp(MAX_KEPT), stamp(MAX_KEPT + 1)])
  })

  it('holds for a keep written as one appended line, and a Clear forgets every tag with the stamps', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(IPFS, stamp(0), { keeping: true, site: 'a.example' })
    for (let at = 1; at < MAX_KEPT; at++) first.handed(IPFS, stamp(at), { keeping: true, site: 'a.example' })
    const second = createForgetSender(fileLedger(path))
    expect(() => { second.handed(IPFS, stamp(MAX_KEPT), { keeping: true, site: 'a.example' }) }).toThrow(refused)
    second.attach(IPFS, () => true)
    second.retiredAll()
    expect(fileLedger(path).load()).toEqual({ handed: {}, owed: {} })
    const third = createForgetSender(fileLedger(path))
    third.handed(IPFS, stamp(MAX_KEPT), { keeping: true, site: 'a.example' })
  })

  it('counts a keep a file of an earlier build holds with no site in a share of its own', () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(IPFS, stamp(0), { keeping: true })
    const second = createForgetSender(fileLedger(path))
    for (let at = 1; at < MAX_KEPT; at++) second.handed(IPFS, stamp(at), { keeping: true })
    expect(() => { second.handed(IPFS, stamp(MAX_KEPT), { keeping: true }) }).toThrow(refused)
    second.handed(IPFS, stamp(MAX_KEPT), { keeping: true, site: 'a.example' })
  })
})
