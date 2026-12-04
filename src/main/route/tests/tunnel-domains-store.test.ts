import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_FOUND_DOMAINS } from '../../../protocols/found-domains.js'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { FoundDomainsStore } from '../tunnel-domains-store.js'

const record = (domain: string, state: FoundDomain['state'] = 'on'): FoundDomain => ({ domain, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 4, state })

function file (): string {
  return join(mkdtempSync(join(tmpdir(), 'found-domains-')), 'found-domains.json')
}

afterEach(() => { setProblemNoter(() => undefined) })

describe('the file of found domains', () => {
  it('keeps what was written across a restart, in the order it was found', () => {
    const path = file()
    const list = [record('.tunnelled'), { ...record('.other-tld', 'off'), carrier: { kind: 'integration' as const, principal: 'integration:https://tunnel.example#carrier' } }]
    expect(new FoundDomainsStore(path).write(list)).toBe(true)
    expect(new FoundDomainsStore(path).read()).toEqual(list)
  })

  it('is no record while there is no file, and says nothing', () => {
    const noted = vi.fn()
    setProblemNoter(noted)
    expect(new FoundDomainsStore(file()).read()).toEqual([])
    expect(noted).not.toHaveBeenCalled()
  })

  it('keeps nothing on disk for a private session, and reports a write as made', () => {
    const store = new FoundDomainsStore(undefined)
    expect(store.write([record('.tunnelled')])).toBe(true)
    expect(store.read()).toEqual([])
  })

  it('reads a file that is not one of ours as no record, keeps a copy of it and notes it once for the report', () => {
    const noted = vi.fn()
    setProblemNoter(noted)
    const log = vi.fn()
    for (const text of ['{not json', JSON.stringify({ version: 2, found: [] }), JSON.stringify({ version: 1, found: 'x' }), '[]']) {
      const path = file()
      writeFileSync(path, text)
      noted.mockClear()
      expect(new FoundDomainsStore(path, log).read(), text).toEqual([])
      expect(readFileSync(`${path}.corrupt`, 'utf8'), text).toBe(text)
      expect(noted).toHaveBeenCalledTimes(1)
      expect(noted).toHaveBeenCalledWith(expect.objectContaining({ area: 'names', code: 'found-domains-unread' }))
    }
  })

  it('reads a file larger than this build writes as no record', () => {
    const path = file()
    writeFileSync(path, JSON.stringify({ version: 1, found: [record('.tunnelled')], padding: 'x'.repeat(70 * 1024) }))
    expect(new FoundDomainsStore(path, () => {}).read()).toEqual([])
    expect(existsSync(`${path}.corrupt`)).toBe(true)
  })

  it('leaves out each record it does not know and each repeat of a domain, and keeps the rest', () => {
    const path = file()
    const good = record('.tunnelled')
    writeFileSync(path, JSON.stringify({ version: 1, found: [good, { ...good, domain: 'tunnelled' }, { ...good, state: 'paused' }, { ...good, carrier: { kind: 'vpn', address: 'x' } }, { ...good, carrier: { kind: 'socks5', address: 'elsewhere:1' } }, record('.second'), 7, null] }))
    expect(new FoundDomainsStore(path).read().map((entry) => entry.domain)).toEqual(['.tunnelled', '.second'])
  })

  it('reads no more than the record holds', () => {
    const path = file()
    writeFileSync(path, JSON.stringify({ version: 1, found: Array.from({ length: MAX_FOUND_DOMAINS + 10 }, (_, index) => record(`.fake-${String(index).padStart(3, '0')}x`)) }))
    expect(new FoundDomainsStore(path).read()).toHaveLength(MAX_FOUND_DOMAINS)
  })

  it('says a write failed and goes on, so the caller\'s memory stays what the person was shown', () => {
    const log = vi.fn()
    const folder = mkdtempSync(join(tmpdir(), 'found-domains-'))
    writeFileSync(join(folder, 'blocked'), '')
    expect(new FoundDomainsStore(join(folder, 'blocked', 'found-domains.json'), log).write([record('.tunnelled')])).toBe(false)
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0]?.[0])).toContain('could not save the domains found for a proxy')
  })
})
