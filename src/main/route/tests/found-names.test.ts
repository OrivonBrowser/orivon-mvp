import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { foundDomainsSubsystem } from '../tunnel-domains-subsystem.js'
import { FOUND_NAME_REFUSED, foundRecordOf, isFoundName } from '../found-names.js'

afterEach(async () => { await foundDomainsSubsystem.beforeQuit?.() })

async function open (found: readonly unknown[]): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'found-names-'))
  writeFileSync(join(dir, 'found-domains.json'), JSON.stringify({ version: 1, found }))
  await foundDomainsSubsystem.afterReady?.({ app: { getPath: () => dir }, privateSession: false, integrations: undefined } as never)
}

const record = (domain: string, state: 'on' | 'off') => ({ domain, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state })

describe('whether a name is under a domain found for a proxy', () => {
  it('finds none before the record is open', () => {
    expect(isFoundName('shop.tunnelled')).toBe(false)
    expect(foundRecordOf('shop.tunnelled')).toBeUndefined()
  })

  it('is true for a name under a found domain, switched on or off, in any spelling the name router reads', async () => {
    await open([record('.tunnelled', 'on'), record('.hushed', 'off')])
    for (const host of ['shop.tunnelled', 'SHOP.Tunnelled.', 'a.b.tunnelled', 'x.hushed', 'shop。tunnelled']) expect(isFoundName(host), host).toBe(true)
    expect(foundRecordOf('shop.tunnelled')).toMatchObject({ domain: '.tunnelled', state: 'on' })
    expect(foundRecordOf('x.hushed')).toMatchObject({ domain: '.hushed', state: 'off' })
  })

  it('is false for every other name and any address', async () => {
    await open([record('.tunnelled', 'on')])
    for (const host of ['example.com', 'tunnelled.example', 'shop.tunnelled.example', '93.184.216.34', '[::1]', 'localhost', 'tunnelled', '']) expect(isFoundName(host), host).toBe(false)
  })

  it('says in the person\'s words where such a name opens', () => {
    expect(FOUND_NAME_REFUSED).toMatch(/proxy.*tunnel integration.*Name resolution/)
  })
})
