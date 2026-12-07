import { describe, expect, it } from 'vitest'
import { MANIFEST_PATH, MAX_BUNDLE_ENTRIES } from '../canonical-path.js'
import { fromBundleTree, isPinnedPath, parsePinRecord, recordOfPin, type PinRecord } from '../pin.js'

const VALID_HASH = 'sha256:2ff5baaa794301118be4270755686fd1438501332ab3b1a199af90815ca4c4fd'
const OTHER_HASH = 'sha256:d7cc8d092809e3f091d7f11a7dcccfceba519540a5f5730f80068b371b358e25'

// Every pin record needs a leaf at the reserved manifest path, exactly as
// every bundle does -- fromBundleTree and parsePinRecord both enforce it, so
// a fixture without one tests nothing reachable.
const MANIFEST_LEAF = { path: MANIFEST_PATH, leaf: OTHER_HASH }

function validRaw (): Record<string, unknown> {
  return {
    schema: 1,
    origin: 'https://app.example.com',
    bundleHash: VALID_HASH,
    assets: [
      { path: '/.well-known/orivon.json', leaf: OTHER_HASH },
      { path: '/index.html', leaf: OTHER_HASH }
    ],
    version: '0.1.0',
    pinnedAt: 1_700_000_000_000
  }
}

describe('parsePinRecord: accepts a well-formed record', () => {
  it('round-trips every field', () => {
    const record = parsePinRecord(validRaw())
    expect(record).toEqual({
      schema: 1,
      origin: 'https://app.example.com',
      bundleHash: VALID_HASH,
      assets: [
        { path: '/.well-known/orivon.json', leaf: OTHER_HASH },
        { path: '/index.html', leaf: OTHER_HASH }
      ],
      version: '0.1.0',
      pinnedAt: 1_700_000_000_000
    })
  })
})

describe('parsePinRecord: never throws, denies by returning null', () => {
  it('a non-object', () => {
    expect(parsePinRecord(null)).toBeNull()
    expect(parsePinRecord(undefined)).toBeNull()
    expect(parsePinRecord('a string')).toBeNull()
    expect(parsePinRecord(42)).toBeNull()
    expect(parsePinRecord([])).toBeNull()
  })

  it('the wrong schema version', () => {
    expect(parsePinRecord({ ...validRaw(), schema: 2 })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), schema: '1' })).toBeNull()
  })

  it('a missing field', () => {
    for (const key of ['schema', 'origin', 'bundleHash', 'assets', 'version', 'pinnedAt']) {
      const raw = validRaw()
      delete raw[key]
      expect(parsePinRecord(raw), `missing ${key}`).toBeNull()
    }
  })

  it('an empty origin', () => {
    expect(parsePinRecord({ ...validRaw(), origin: '' })).toBeNull()
  })

  // `origin` is the field that says which app a pin belongs to, and it is
  // matched against Grant.origin. Until origin.ts landed on main there was no
  // canonical definition to hold it to and any non-empty string passed. Same
  // stance as the asset paths: already-canonical or rejected, never repaired --
  // a pin spelled differently from the grant ledger's spelling of the same
  // origin is a bug, and silently normalising it here would hide it.
  it('an origin that is not already a canonical origin', () => {
    for (const origin of [
      'not-an-origin',
      'https://app.example.com/', // trailing slash
      'https://app.example.com/path', // a path is not part of an origin
      'https://x.example.', // trailing DNS dot: one origin, but spelled the other way (A14)
      'HTTPS://app.example.com', // scheme case
      'file:///etc/passwd',
      'https://user:pw@app.example.com'
    ]) {
      expect(
        parsePinRecord({ ...validRaw(), origin }),
        `should refuse ${JSON.stringify(origin)}`
      ).toBeNull()
    }
  })

  it('the canonical origin forms that must be accepted', () => {
    for (const origin of ['https://app.example.com', 'https://x.example:8443', 'http://localhost:5173']) {
      expect(parsePinRecord({ ...validRaw(), origin })?.origin, origin).toBe(origin)
    }
  })

  it('a bundleHash that is not sha256:<64 lowercase hex>', () => {
    expect(parsePinRecord({ ...validRaw(), bundleHash: 'not-a-hash' })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), bundleHash: VALID_HASH.toUpperCase() })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), bundleHash: VALID_HASH.slice(0, -1) })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), bundleHash: `md5:${'a'.repeat(32)}` })).toBeNull()
  })

  it('assets that is not an array', () => {
    expect(parsePinRecord({ ...validRaw(), assets: {} })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), assets: 'nope' })).toBeNull()
  })

  // Each carries the manifest leaf so the subject of the test is the ONLY
  // reason to reject -- see the note on the canonical-path case below.
  it('an asset entry missing path or leaf, or with a bad leaf shape', () => {
    expect(parsePinRecord({ ...validRaw(), assets: [MANIFEST_LEAF, { leaf: OTHER_HASH }] })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), assets: [MANIFEST_LEAF, { path: '/a' }] })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), assets: [MANIFEST_LEAF, { path: '/a', leaf: 'bad' }] })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), assets: [MANIFEST_LEAF, '/a'] })).toBeNull()
  })

  it('an empty asset path', () => {
    expect(parsePinRecord({ ...validRaw(), assets: [MANIFEST_LEAF, { path: '', leaf: OTHER_HASH }] })).toBeNull()
  })

  // A pin record is read back from disk, and pin.ts's own header says it must
  // be treated with the same suspicion as any other externally-supplied
  // document. Until 2026-08-27 `path` was checked for `typeof === 'string' &&
  // length > 0` and nothing else, so bundle-hash.ts and pin.ts disagreed about
  // what a pinned path is -- one rejecting traversal segments, NUL bytes and
  // non-canonical spellings, the other accepting all of them. The record is
  // also the map the code cache is laid out from (ADR-0009), so the more
  // permissive of the two decides what actually gets written to disk.
  it('an asset path that is not a valid canonical path', () => {
    for (const path of [
      '../../../../etc/passwd',
      '/../escape.js',
      '/a\u0000b.js',
      'relative.js',
      'C:\\Windows\\System32\\x.dll',
      '/a b.js', // not canonical: real form is /a%20b.js
      '/%zz.js', // undecodable escape
      `/${'a'.repeat(2000)}.js` // over the path length cap
    ]) {
      // The manifest leaf is present so the ONLY reason to reject is `path`.
      // Without it this test passed vacuously once parseAssets started
      // requiring a manifest leaf -- caught by mutation M6, which survived
      // reverting this very check.
      expect(
        parsePinRecord({ ...validRaw(), assets: [MANIFEST_LEAF, { path, leaf: OTHER_HASH }] }),
        `should refuse ${JSON.stringify(path)}`
      ).toBeNull()
    }
  })

  // The loader answers a folder with a pinned index.html and redirects a
  // folder without its slash to the slash form, so what keeps that redirect
  // on the origin is that none of these can be a pinned path.
  it('a folder path that would send a redirect to another origin', () => {
    for (const path of ['//evil.example/index.html', '/%5Cevil/index.html', '/%2F%2Fevil/index.html']) {
      expect(
        parsePinRecord({ ...validRaw(), assets: [MANIFEST_LEAF, { path, leaf: OTHER_HASH }] }),
        `should refuse ${JSON.stringify(path)}`
      ).toBeNull()
    }
  })

  it('duplicate asset paths', () => {
    expect(
      parsePinRecord({
        ...validRaw(),
        assets: [
          MANIFEST_LEAF,
          { path: '/a.js', leaf: OTHER_HASH },
          { path: '/a.js', leaf: VALID_HASH }
        ]
      })
    ).toBeNull()
  })

  // parsePinRecord must refuse every record bundleTree() could not have
  // produced, or the two hold different lines and the more permissive one --
  // the one reading untrusted bytes off disk -- decides what the cache
  // reconstructs. Each of these was accepted before 2026-08-27.
  it('a record bundleTree() could not have produced', () => {
    const raw = validRaw()
    // No leaf at the reserved manifest path.
    expect(parsePinRecord({ ...raw, assets: [{ path: '/index.html', leaf: OTHER_HASH }] })).toBeNull()
    // An empty asset set -- fail-closed either way, but fromBundleTree throws
    // on it and these two must agree.
    expect(parsePinRecord({ ...raw, assets: [] })).toBeNull()
    // Paths that collide under the folding rule bundleTree applies.
    expect(
      parsePinRecord({
        ...raw,
        assets: [
          { path: '/.well-known/orivon.json', leaf: OTHER_HASH },
          { path: '/App.js', leaf: OTHER_HASH },
          { path: '/app.js', leaf: OTHER_HASH }
        ]
      })
    ).toBeNull()
  })

  it('more pinned assets than a bundle may contain', () => {
    const assets = [{ path: '/.well-known/orivon.json', leaf: OTHER_HASH }]
    for (let i = 0; i <= MAX_BUNDLE_ENTRIES; i += 1) assets.push({ path: `/f${i}.js`, leaf: OTHER_HASH })
    expect(parsePinRecord({ ...validRaw(), assets })).toBeNull()
  })

  it('pinnedAt that is not a finite number', () => {
    expect(parsePinRecord({ ...validRaw(), pinnedAt: 'yesterday' })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), pinnedAt: Number.NaN })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), pinnedAt: Number.POSITIVE_INFINITY })).toBeNull()
  })

  // The concrete attack Object.hasOwn exists to stop: a __proto__ key must
  // not resolve through the prototype chain to something that looks valid.
  it('a prototype-polluting origin does not resolve through the chain', () => {
    const raw = JSON.parse('{"__proto__":{"origin":"https://evil.example"}}') as Record<string, unknown>
    const merged = { ...validRaw(), ...raw }
    delete merged.origin
    expect(parsePinRecord(merged)).toBeNull()
  })

  it('a non-array is refused rather than throwing on .some/.map', () => {
    expect(() => parsePinRecord({ ...validRaw(), assets: 5 })).not.toThrow()
  })
})

describe('isPinnedPath: fail-closed membership, exact match only', () => {
  const pin: PinRecord = {
    schema: 1,
    origin: 'https://app.example.com',
    bundleHash: VALID_HASH,
    assets: [
      { path: '/.well-known/orivon.json', leaf: OTHER_HASH },
      { path: '/App.js', leaf: OTHER_HASH },
      { path: '/a%2Fb.js', leaf: OTHER_HASH }
    ],
    version: '0.1.0',
    pinnedAt: 0
  }

  it('a pinned path is allowed', () => {
    expect(isPinnedPath(pin, '/App.js')).toBe(true)
  })

  it('an unrelated path is denied', () => {
    expect(isPinnedPath(pin, '/not-pinned.js')).toBe(false)
  })

  it('a path differing only by case is denied', () => {
    expect(isPinnedPath(pin, '/app.js')).toBe(false)
  })

  it('a path differing only by a trailing slash is denied', () => {
    expect(isPinnedPath(pin, '/App.js/')).toBe(false)
  })

  it('a path differing only by percent-encoding is denied', () => {
    // pinned form is '/a%2Fb.js' (encoded); the decoded form must not match.
    expect(isPinnedPath(pin, '/a/b.js')).toBe(false)
  })

  it('the empty path is denied', () => {
    expect(isPinnedPath(pin, '')).toBe(false)
  })

  it('a pin with no assets denies everything', () => {
    expect(isPinnedPath({ ...pin, assets: [] }, '/App.js')).toBe(false)
  })
})

describe('fromBundleTree: rejects a record that could not have come from bundleTree()', () => {
  it('an empty origin', () => {
    expect(() => fromBundleTree('', VALID_HASH, [MANIFEST_LEAF, { path: '/a', leaf: OTHER_HASH }], '0.1.0', 0)).toThrow()
  })

  it('a non-canonical origin', () => {
    expect(() =>
      fromBundleTree('https://x.example/path', VALID_HASH, [MANIFEST_LEAF, { path: '/a', leaf: OTHER_HASH }], '0.1.0', 0)
    ).toThrow()
  })

  it('a malformed bundle hash', () => {
    expect(() => fromBundleTree('https://x.example', 'nope', [MANIFEST_LEAF, { path: '/a', leaf: OTHER_HASH }], '0.1.0', 0)).toThrow()
  })

  it('zero assets', () => {
    expect(() => fromBundleTree('https://x.example', VALID_HASH, [], '0.1.0', 0)).toThrow()
  })

  it('an empty version', () => {
    expect(() => fromBundleTree('https://x.example', VALID_HASH, [MANIFEST_LEAF, { path: '/a', leaf: OTHER_HASH }], '', 0)).toThrow()
  })

  it('a non-finite pinnedAt', () => {
    expect(() =>
      fromBundleTree('https://x.example', VALID_HASH, [MANIFEST_LEAF, { path: '/a', leaf: OTHER_HASH }], '0.1.0', Number.NaN)
    ).toThrow()
  })

  // The constructor is exported, so it is reachable with an asset list that
  // did not come from bundleTree(). It must hold the same line parsePinRecord
  // does, or the two ways of building a record disagree.
  it('an asset path bundleTree() could not have produced', () => {
    expect(() =>
      fromBundleTree('https://x.example', VALID_HASH, [MANIFEST_LEAF, { path: '/../escape.js', leaf: OTHER_HASH }], '0.1.0', 0)
    ).toThrow()
  })

  it('a folder path that would send a redirect to another origin', () => {
    for (const path of ['//evil.example/index.html', '/%5Cevil/index.html', '/%2F%2Fevil/index.html']) {
      expect(
        () => fromBundleTree('https://x.example', VALID_HASH, [MANIFEST_LEAF, { path, leaf: OTHER_HASH }], '0.1.0', 0),
        `should refuse ${JSON.stringify(path)}`
      ).toThrow()
    }
  })

  it('a malformed leaf digest', () => {
    expect(() =>
      fromBundleTree('https://x.example', VALID_HASH, [MANIFEST_LEAF, { path: '/a', leaf: 'not-a-digest' }], '0.1.0', 0)
    ).toThrow()
  })

  it('duplicate asset paths', () => {
    expect(() =>
      fromBundleTree(
        'https://x.example',
        VALID_HASH,
        [
          MANIFEST_LEAF,
          { path: '/a', leaf: OTHER_HASH },
          { path: '/a', leaf: VALID_HASH }
        ],
        '0.1.0',
        0
      )
    ).toThrow()
  })

  // `readonly` is a compile-time claim, not a runtime one. Validating the
  // caller's array and then storing it BY REFERENCE means every check above
  // can be undone after the record exists -- and the record is T21's
  // allowlist. Found by adversarial review of the first round of these fixes.
  it('copies the asset list rather than aliasing the caller-s array', () => {
    const assets = [MANIFEST_LEAF, { path: '/a.js', leaf: OTHER_HASH }]
    const record = fromBundleTree('https://x.example', VALID_HASH, assets, '0.1.0', 1)
    assets.push({ path: '/../evil.js', leaf: 'not-even-a-digest' })
    expect(record.assets).toHaveLength(2)
    expect(isPinnedPath(record, '/../evil.js')).toBe(false)
  })

  it('accepts a well-formed set and round-trips through parsePinRecord', () => {
    const built = fromBundleTree(
      'https://x.example',
      VALID_HASH,
      [MANIFEST_LEAF, { path: '/a', leaf: OTHER_HASH }],
      '0.1.0',
      1_700_000_000_000
    )
    expect(parsePinRecord(built)).toEqual(built)
  })
})

describe('the content address of a bundle fetched from IPFS', () => {
  const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
  const content = { cid: CID, via: 'ipfs', block: 20_000_000, pointersVerified: true }

  it('round-trips, and is absent from a record without one', () => {
    expect(parsePinRecord({ ...validRaw(), content })?.content).toEqual(content)
    expect(parsePinRecord(validRaw())).not.toHaveProperty('content')
  })

  it('records a Swarm reference as the content a name led to', () => {
    expect(parsePinRecord({ ...validRaw(), content: { cid: CID, via: 'swarm', pointersVerified: true } })?.content).toEqual({ cid: CID, via: 'swarm', pointersVerified: true })
  })

  it('may omit the block, as a test fixture name does', () => {
    expect(parsePinRecord({ ...validRaw(), content: { cid: CID, via: 'ipns-key', pointersVerified: true } })?.content).toEqual({ cid: CID, via: 'ipns-key', pointersVerified: true })
  })

  it('reads a pin that records no node as it always did, and keeps the node a pin records', () => {
    const unproven = { ...content, pointersVerified: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } }
    expect(parsePinRecord({ ...validRaw(), content })?.content).not.toHaveProperty('answeredBy')
    expect(parsePinRecord({ ...validRaw(), content: unproven })?.content).toEqual(unproven)
  })

  it('makes the whole record unreadable when a node that cannot prove its answers sits under a verified name', () => {
    expect(parsePinRecord({ ...validRaw(), content: { ...content, pointersVerified: true, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } } })).toBeNull()
  })

  it('believes the node a pin records as having proved its answer, by its word and not by its id', () => {
    for (const id of ['drpc', 'helios', 'a-node-the-person-installed']) {
      const answeredBy = { id, provider: 'Some node', proven: true }
      expect(parsePinRecord({ ...validRaw(), content: { ...content, answeredBy } })?.content, id).toEqual({ ...content, answeredBy })
    }
  })

  it('still reads a pin recorded with the light client by its old id, proven', () => {
    const answeredBy = { id: 'helios', provider: 'Helios', proven: true }
    expect(parsePinRecord({ ...validRaw(), content: { ...content, pointersVerified: true, answeredBy } })?.content).toEqual({ ...content, pointersVerified: true, answeredBy })
  })

  it('keeps the name resolver a pin records as having said the name, with the registry id of its row, its word on its proof and the nodes it read through', () => {
    const unproven = { ...content, pointersVerified: false, resolver: { row: 'https://names.example#names', provider: 'Names', proven: false, provedBy: ['n0123456789ab'] } }
    const proven = { ...content, resolver: { row: 'https://names.example#names', provider: 'Names', proven: true } }
    expect(parsePinRecord({ ...validRaw(), content: unproven })?.content).toEqual(unproven)
    expect(parsePinRecord({ ...validRaw(), content: proven })?.content).toEqual(proven)
    expect(parsePinRecord({ ...validRaw(), content })?.content).not.toHaveProperty('resolver')
  })

  it('keeps the row of the reader whose word is the CID of a key, only for a name that led to a key whose chain was not verified', () => {
    const keyed = { ...content, via: 'ipns-key', pointersVerified: false, reader: { row: 'https://reader.example#reader' } }
    expect(parsePinRecord({ ...validRaw(), content: keyed })?.content).toMatchObject({ reader: { row: 'https://reader.example#reader' } })
    const { reader: _none, ...unread } = keyed
    expect(parsePinRecord({ ...validRaw(), content: unread })?.content).not.toHaveProperty('reader')
    for (const bad of [{ ...keyed, via: 'ipfs' }, { ...keyed, pointersVerified: true }, { ...keyed, reader: { row: '' } }, { ...keyed, reader: { row: 'x'.repeat(513) } }, { ...keyed, reader: 'a row' }, { ...keyed, reader: {} }]) {
      expect(parsePinRecord({ ...validRaw(), content: bad })).toBeNull()
    }
  })

  it('reads a pin whose resolver records no row, which no reader can tie to a row of the browser', () => {
    const rowless = { ...content, resolver: { provider: 'Names', proven: true } }
    expect(parsePinRecord({ ...validRaw(), content: rowless })?.content).toEqual(rowless)
  })

  it('makes the whole record unreadable when a resolver that did not prove its answer sits under a verified name, or beside a node that answered, or is malformed', () => {
    const node = { id: 'drpc', provider: 'dRPC', proven: true }
    expect(parsePinRecord({ ...validRaw(), content: { ...content, pointersVerified: true, resolver: { provider: 'Names', proven: false } } })).toBeNull()
    expect(parsePinRecord({ ...validRaw(), content: { ...content, answeredBy: node, resolver: { provider: 'Names', proven: true } } })).toBeNull()
    const tooMany = Array.from({ length: 17 }, (_, at) => `n${String(at)}`)
    for (const resolver of [null, 'Names', {}, { provider: 'Names' }, { proven: true }, { provider: '', proven: true }, { provider: 'n'.repeat(65), proven: true }, { provider: 'Na\u202Eme', proven: true }, { provider: 'Names', proven: true, provedBy: 'n1' }, { provider: 'Names', proven: true, provedBy: tooMany }, { provider: 'Names', proven: true, provedBy: ['N 1'] }, { provider: 'Names', proven: true, provedBy: [1] }, { row: '', provider: 'Names', proven: true }, { row: 7, provider: 'Names', proven: true }, { row: 'r'.repeat(513), provider: 'Names', proven: true }, { row: 'https://a.example#a\u202e', provider: 'Names', proven: true }]) {
      expect(parsePinRecord({ ...validRaw(), content: { ...content, resolver } }), JSON.stringify(resolver)).toBeNull()
    }
  })

  it('makes the whole record unreadable when a recorded node is malformed', () => {
    for (const answeredBy of [null, 'dRPC', {}, { provider: 'dRPC', proven: true }, { id: '', provider: 'dRPC', proven: true }, { id: 'drpc', provider: 'dRPC' }, { id: 'drpc', provider: '', proven: true }, { id: 'drpc', provider: 'n'.repeat(65), proven: true }, { id: 'drpc', provider: 'dRPC', proven: 'no' }, { id: 'drpc', provider: 'a\u0000b', proven: true }, { id: 'drpc', provider: 'a\u202eb', proven: true }, { id: 'dr\u200bpc', provider: 'dRPC', proven: true }]) {
      expect(parsePinRecord({ ...validRaw(), content: { ...content, answeredBy } })).toBeNull()
    }
  })

  it('makes the whole record unreadable when malformed, never silently dropped', () => {
    for (const bad of [null, 'x', { ...content, cid: 'QmNotBase32' }, { ...content, via: 'arweave' }, { ...content, block: -1 }, { ...content, block: 1.5 }, { cid: CID, via: 'ipfs' }]) {
      expect(parsePinRecord({ ...validRaw(), content: bad })).toBeNull()
    }
  })

  it('keeps the text record a name was installed from, and reads an older pin as the owner\'s contenthash', () => {
    const fromRecord = { ...content, record: 'ipfs' }
    expect(parsePinRecord({ ...validRaw(), content: fromRecord })?.content).toEqual(fromRecord)
    expect(parsePinRecord({ ...validRaw(), content: { cid: CID, via: 'swarm', pointersVerified: true, record: 'bzz' } })?.content).toEqual({ cid: CID, via: 'swarm', pointersVerified: true, record: 'bzz' })
    expect(parsePinRecord({ ...validRaw(), content })?.content).not.toHaveProperty('record')
  })

  it('makes the whole record unreadable for a record that is not a text record a bundle comes from', () => {
    for (const record of ['contenthash', 'https', 'arw', 'IPFS', '', 5, null, {}, ['ipfs']]) {
      expect(parsePinRecord({ ...validRaw(), content: { ...content, record } }), String(record)).toBeNull()
    }
  })

  it('names the record an update check reads again: the text record, the owner\'s contenthash for a pin with none, nothing for a pin with no name', () => {
    const pinned = (content?: object): NonNullable<ReturnType<typeof parsePinRecord>> => parsePinRecord({ ...validRaw(), ...(content === undefined ? {} : { content }) })!
    expect(recordOfPin(pinned({ ...content, record: 'ipfs' }))).toBe('ipfs')
    expect(recordOfPin(pinned({ cid: CID, via: 'swarm', pointersVerified: true, record: 'bzz' }))).toBe('bzz')
    expect(recordOfPin(pinned(content))).toBe('contenthash')
    expect(recordOfPin(pinned())).toBeUndefined()
    expect(recordOfPin(null)).toBeUndefined()
  })

  it('is carried by fromBundleTree, checked the same way', () => {
    const assets = [MANIFEST_LEAF, { path: '/index.html', leaf: OTHER_HASH }]
    expect(fromBundleTree('https://site.eth', VALID_HASH, assets, '1.0.0', 1, { cid: CID, via: 'dnslink', pointersVerified: false }).content)
      .toEqual({ cid: CID, via: 'dnslink', pointersVerified: false })
    expect(() => fromBundleTree('https://site.eth', VALID_HASH, assets, '1.0.0', 1, { cid: 'nope', via: 'ipfs', pointersVerified: true })).toThrow()
    expect(fromBundleTree('https://site.eth', VALID_HASH, assets, '1.0.0', 1, { cid: CID, via: 'ipfs', pointersVerified: true, record: 'ipfs' }).content).toHaveProperty('record', 'ipfs')
    expect(() => fromBundleTree('https://site.eth', VALID_HASH, assets, '1.0.0', 1, { cid: CID, via: 'ipfs', pointersVerified: true, record: 'https' as 'ipfs' })).toThrow()
  })
})
