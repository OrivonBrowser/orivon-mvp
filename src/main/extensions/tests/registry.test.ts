import { describe, expect, it } from 'vitest'
import { describeUpdater, parseRegistry, serializeRegistry, type InstalledExtension } from '../registry.js'

const BASE: InstalledExtension = {
  id: 'abcdefghijklmnopabcdefghijklmnop',
  name: 'Fixture',
  version: '1.0.0',
  enabled: true,
  installedAt: 1000,
  updatedAt: 1000,
  source: { kind: 'unpacked', from: '/home/person/my-extension' },
  updater: { kind: 'none', reason: 'unpacked extensions have no update mechanism' },
  path: '/userData/extensions/u-aaaa/1.0.0',
  stripped: { permissions: [], optionalPermissions: [], declarativeNetRequest: undefined }
}

describe('describeUpdater', () => {
  it('names the folder to reload for an unpacked extension', () => {
    expect(describeUpdater(BASE)).toBe('No automatic updates. Reload it from /home/person/my-extension to pick up changes.')
  })

  it('says to install a newer file for a .crx-sourced extension', () => {
    const entry: InstalledExtension = { ...BASE, source: { kind: 'file', fileName: 'my-extension.crx' } }
    expect(describeUpdater(entry)).toBe('No automatic updates. Install a newer file to update it.')
  })

  it('does not promise an in-place update for a .zip-sourced extension', () => {
    const entry: InstalledExtension = { ...BASE, source: { kind: 'file', fileName: 'my-extension.zip' } }
    expect(describeUpdater(entry)).toBe(
      'No automatic updates. A newer .zip with the same key updates it in place; ' +
      'a .zip with no key, or a different key, installs as a separate extension.'
    )
  })

  it('says a bundled extension comes with Orivon and is updated with it', () => {
    const text = describeUpdater({ ...BASE, source: { kind: 'bundled', folder: 'x' }, updater: { kind: 'none', reason: 'comes with Orivon' } })
    expect(text).toContain('updated with')
    expect(text).toContain('Orivon')
  })

  it('names the Chrome Web Store and its check cadence for a store-updated extension', () => {
    const entry: InstalledExtension = {
      ...BASE,
      source: { kind: 'store', storeId: 'abcdefghijklmnopabcdefghijklmnop' },
      updater: { kind: 'store', lastCheckedAt: 1000 }
    }
    const description = describeUpdater(entry)
    expect(description).toContain('Chrome Web Store')
    expect(description).toContain('every 5 hours')
    expect(description).toContain('signatures')
  })
})

describe('describeUpdater for an extension a site carries', () => {
  const carried: InstalledExtension = {
    ...BASE,
    source: { kind: 'site', origin: 'https://bisq.eth', declarationId: 'blocker', crxPath: 'blocker.crx', hash: 'a'.repeat(64) },
    updater: { kind: 'site', lastCheckedAt: 1000 }
  }

  it('says the site updates it, checked against the hash the site declares, and that more access asks again', () => {
    const description = describeUpdater(carried)
    expect(description).toContain('https://bisq.eth')
    expect(description).toContain('hash')
    expect(description).toContain('asks again')
    expect(description).toContain('Last checked 1970-01-01T00:00:01.000Z.')
  })

  it('says why a version was held back, as a sentence', () => {
    expect(describeUpdater({ ...carried, updater: { kind: 'site', lastResult: 'needs your approval: more access' } })).toContain('needs your approval: more access.')
  })
})

describe('parseRegistry / serializeRegistry round-trip', () => {
  it('round-trips an empty registry', () => {
    expect(parseRegistry(serializeRegistry([]))).toEqual({ entries: [], corrupt: false })
  })

  it('round-trips a registry with entries of every source and updater kind', () => {
    const entries: InstalledExtension[] = [
      BASE,
      { ...BASE, id: 'b', source: { kind: 'file', fileName: 'x.zip' } },
      { ...BASE, id: 'd', source: { kind: 'bundled', folder: 'blocker' }, updater: { kind: 'none', reason: 'comes with Orivon' } },
      { ...BASE, id: 'e', source: { kind: 'bundled', folder: 'blocker', package: 'orivon.extensions', declaration: 'blocker', hash: 'a'.repeat(64) }, updater: { kind: 'none', reason: 'comes with Orivon' } },
      {
        ...BASE,
        id: 'c',
        source: { kind: 'store', storeId: 'c' },
        updater: { kind: 'store', lastCheckedAt: 5, lastResult: 'up to date' },
        stripped: { permissions: ['webRequest'], optionalPermissions: ['nativeMessaging'], declarativeNetRequest: { rule_resources: [] } }
      },
      {
        ...BASE,
        id: 'd',
        source: { kind: 'site', origin: 'https://bisq.eth', declarationId: 'blocker', crxPath: 'blocker.crx', hash: 'b'.repeat(64) },
        updater: { kind: 'site', lastCheckedAt: 7, lastResult: 'installed', declinedHash: 'c'.repeat(64), publisher: { kind: 'owner', owner: `0x${'a1'.repeat(20)}` } }
      }
    ]
    const result = parseRegistry(serializeRegistry(entries))
    expect(result.corrupt).toBe(false)
    expect(result.entries).toEqual(entries)
  })
})

describe('parseRegistry: a publisher stored under its earlier kind', () => {
  it('is read as the publisher of kind owner it stood for', () => {
    const entry = { ...BASE, source: { kind: 'site', origin: 'https://bisq.eth', declarationId: 'blocker', crxPath: 'blocker.crx', hash: 'a'.repeat(64) }, updater: { kind: 'site', publisher: { kind: 'ens', owner: `0x${'a1'.repeat(20)}` } } }
    const parsed = parseRegistry(JSON.stringify({ extensions: [entry] }))
    expect(parsed.entries[0]?.updater).toEqual({ kind: 'site', publisher: { kind: 'owner', owner: `0x${'a1'.repeat(20)}` } })
  })
})

describe('parseRegistry: a publisher the model does not write', () => {
  it('is read as none, which holds the extension\'s updates back rather than taking them from an unknown publisher', () => {
    // An owner is any account as its namespace wrote it, so the publishers below are ones no read writes: not text, empty, too long, or
    // holding a character that would reorder what a sheet shows.
    for (const owner of [7, '', 'a'.repeat(91), 'abc\u202edef', 'abc\ndef']) {
      const entry = { ...BASE, source: { kind: 'site', origin: 'https://bisq.eth', declarationId: 'blocker', crxPath: 'blocker.crx', hash: 'a'.repeat(64) }, updater: { kind: 'site', publisher: { kind: 'owner', owner } } }
      const parsed = parseRegistry(JSON.stringify({ extensions: [entry] }))
      expect(parsed.corrupt).toBe(false)
      expect(parsed.entries[0]?.updater).toEqual({ kind: 'site' })
    }
  })
})

describe('parseRegistry: the judgement kept with an extension', () => {
  const carried = { ...BASE, source: { kind: 'site', origin: 'https://bisq.eth', declarationId: 'blocker', crxPath: 'blocker.crx', hash: 'a'.repeat(64) }, updater: { kind: 'site' } } as const

  it('round-trips the level and the provider, and an entry with none stays without', () => {
    const entries: InstalledExtension[] = [{ ...carried, judgement: { level: 3, by: 'Attila' } }, BASE]
    expect(parseRegistry(serializeRegistry(entries))).toEqual({ entries, corrupt: false })
  })

  it('is read as none when it is not a level from 1 to 4 and a provider\'s name, rather than as a level nobody gave', () => {
    for (const judgement of [{ level: 0, by: 'Attila' }, { level: 5, by: 'Attila' }, { level: 3.5, by: 'Attila' }, { level: '3', by: 'Attila' }, { level: 3 }, { level: 3, by: '' }, { level: 3, by: 7 }, 'L3', null, []]) {
      const parsed = parseRegistry(JSON.stringify({ extensions: [{ ...carried, judgement }] }))
      expect(parsed.corrupt).toBe(false)
      expect(parsed.entries[0]).toEqual(carried)
    }
  })
})

describe('parseRegistry: corrupt input fails closed to empty, never throws', () => {
  const cases: ReadonlyArray<{ label: string, raw: string }> = [
    { label: 'not JSON at all', raw: 'this is not json{{{' },
    { label: 'a JSON array instead of an object', raw: '[]' },
    { label: 'an object with no extensions key', raw: '{}' },
    { label: 'extensions not an array', raw: '{"extensions": "nope"}' },
    { label: 'an entry missing a required field', raw: JSON.stringify({ extensions: [{ id: 'x' }] }) },
    {
      label: 'an entry with an unrecognised source kind',
      raw: JSON.stringify({ extensions: [{ ...BASE, source: { kind: 'ftp', from: 'x' } }] })
    },
    ...['../up', 'a/b', '', '.hidden', 'a\\b'].map((folder) => ({
      label: `a bundled entry whose folder is ${JSON.stringify(folder)}, which could name a place outside the application's own`,
      raw: JSON.stringify({ extensions: [{ ...BASE, source: { kind: 'bundled', folder } }] })
    })),
    {
      label: 'a site source missing its hash',
      raw: JSON.stringify({ extensions: [{ ...BASE, source: { kind: 'site', origin: 'https://bisq.eth', declarationId: 'blocker', crxPath: 'blocker.crx' } }] })
    },
    {
      label: 'one good entry alongside one malformed entry -- the whole file fails closed',
      raw: JSON.stringify({ extensions: [BASE, { id: 'only-an-id' }] })
    }
  ]

  it.each(cases)('$label', ({ raw }) => {
    expect(() => parseRegistry(raw)).not.toThrow()
    expect(parseRegistry(raw)).toEqual({ entries: [], corrupt: true })
  })
})

describe('the package a bundled extension is recorded as carried by', () => {
  const read = (source: object): unknown => parseRegistry(JSON.stringify({ extensions: [{ ...BASE, source }] })).entries[0]?.source

  it('is kept with its declaration and the file it pins, and left out of an entry written before it was recorded', () => {
    expect(read({ kind: 'bundled', folder: 'a', package: 'orivon.extensions', declaration: 'blocker', hash: 'a'.repeat(64) })).toEqual({ kind: 'bundled', folder: 'a', package: 'orivon.extensions', declaration: 'blocker', hash: 'a'.repeat(64) })
    expect(read({ kind: 'bundled', folder: 'a' })).toEqual({ kind: 'bundled', folder: 'a' })
  })

  it('is not kept without its declaration or its file, nor when it is not text, so a half-written record reads as none', () => {
    expect(read({ kind: 'bundled', folder: 'a', package: 'orivon.extensions' })).toEqual({ kind: 'bundled', folder: 'a' })
    expect(read({ kind: 'bundled', folder: 'a', package: 'orivon.extensions', declaration: 'blocker' })).toEqual({ kind: 'bundled', folder: 'a' })
    expect(read({ kind: 'bundled', folder: 'a', package: 5, declaration: 'blocker', hash: 'a'.repeat(64) })).toEqual({ kind: 'bundled', folder: 'a' })
  })
})
