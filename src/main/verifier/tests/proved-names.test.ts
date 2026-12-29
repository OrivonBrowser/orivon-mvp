// What a proved load of a name is remembered as: the shapes main holds a host to, what the store keeps and what forgets it.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProvedName } from '../../../protocols/verifier-host/protocol.js'
import { MAX_PROVED_NAMES, MAX_PROVED_NAME_CHARS } from '../../../protocols/verifier-host/protocol.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'
import { isFromHost } from '../host-messages.js'
import { VerifierStore } from '../verifier-store.js'

const proved: ProvedName = {
  name: 'a.eth', resolver: 'names', servedRow: 'node', at: 5,
  records: [{ type: 'contenthash', pointer: ipfsContent('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'), provenance: { via: 'integration', provider: 'Names', proven: true, block: 3 } }]
}

const dirs: string[] = []
function made (prefix: string): VerifierStore {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return new VerifierStore(join(dir, 'verifier'))
}

beforeEach(() => { routeDomains('eth') })
afterEach(() => {
  routeNothing()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('isFromHost name-proved', () => {
  const message = { type: 'name-proved', host: 'a.eth', proved }

  it('takes a record of a name, and the forgetting of it', () => {
    expect(isFromHost(message)).toBe(true)
    expect(isFromHost({ ...message, proved: null })).toBe(true)
  })

  it.each([
    ['a host that is no top-level-domain name', { host: 'example.com' }],
    ['a record with a shape no resolver hands over', { proved: { ...proved, records: [{ type: 'contenthash' }] } }],
    ['a record a chain node said, which the host never has', { proved: { ...proved, records: [{ ...proved.records[0], provenance: { via: 'chain' } }] } }],
    ['no row that served', { proved: { ...proved, servedRow: undefined } }],
    ['more than one name may take', { proved: { ...proved, resolver: 'r', records: Array.from({ length: 200 }, () => proved.records[0]) } }]
  ])('refuses %s', (_what, fields) => {
    expect(isFromHost({ ...message, ...fields })).toBe(false)
  })

  it('has a bound a real record sits far under', () => {
    expect(JSON.stringify(proved).length).toBeLessThan(MAX_PROVED_NAME_CHARS / 8)
  })
})

describe('VerifierStore: proved names', () => {
  it('keeps them across runs and forgets them with the scheme of the name, and with all schemes', async () => {
    const store = made('orivon-proved-')
    const dir = store.directory
    store.recordProvedName('a.eth', proved)
    store.recordProvedName('b.eth', { ...proved, name: 'b.eth' })
    store.recordProvedName('c.eth', { ...proved, name: 'c.eth' })
    await store.flush()
    expect(Object.keys(new VerifierStore(dir).allProvedNames())).toEqual(['a.eth', 'b.eth', 'c.eth'])
    store.forgetNameScheme('a.eth')
    store.recordProvedName('b.eth', null)
    expect(Object.keys(store.allProvedNames())).toEqual(['c.eth'])
    await store.forgetNameSchemes()
    expect(new VerifierStore(dir).allProvedNames()).toEqual({})
  })

  it.each([[false], [true]])('forgets a site’s name when a Delete retires its partition, its id kept: %s', (keepId) => {
    const store = made('orivon-proved-')
    store.recordProvedName('a.eth', proved)
    store.codePartitions.retire('https://a.eth', undefined, { keepId })
    expect(store.allProvedNames()).toEqual({})
  })

  it('keeps at most as many as the bound, the least recently used dropped', () => {
    const store = made('orivon-proved-')
    for (let each = 0; each <= MAX_PROVED_NAMES; each++) store.recordProvedName(`n${String(each)}.eth`, proved)
    const names = Object.keys(store.allProvedNames())
    expect(names).toHaveLength(MAX_PROVED_NAMES)
    expect(names).not.toContain('n0.eth')
  })

  it('writes nothing of a private session, and remembers it for the run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-private-'))
    dirs.push(dir)
    const store = new VerifierStore(join(dir, 'verifier'))
    store.recordProvedName('a.eth', proved)
    await store.flush()
    store.flushSync()
    expect(Object.keys(store.allProvedNames())).toEqual(['a.eth'])
    expect(existsSync(join(dir, 'verifier', 'proved-names.json'))).toBe(false)
  })
})
