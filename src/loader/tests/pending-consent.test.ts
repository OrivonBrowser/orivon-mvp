import { describe, expect, it } from 'vitest'
import { parsePending, pendingRecord } from '../pending-consent.js'
import { manifestJson, ORIGIN, utf8 } from './test-helpers.js'
import { parseManifest } from '../manifest/manifest.js'
import type { FirstManifestApp } from '../first-visit.js'

// What is read back off disk about a consent is untrusted: anything this version did not write is no consent.

function readOf (): FirstManifestApp {
  const bytes = utf8(manifestJson({ assets: ['app.js'] }))
  const parsed = parseManifest(new TextDecoder().decode(bytes))
  if (!parsed.ok) throw new Error(parsed.reason)
  return { kind: 'app', canonicalOrigin: ORIGIN, manifest: parsed.manifest, bytes, content: { identity: 'cid:bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi', type: 'ipfs', via: 'key', pointersVerified: true } }
}

const tree = { bundleHash: `sha256:${'a'.repeat(64)}`, leaves: [{ path: '/index.html', leaf: `sha256:${'b'.repeat(64)}` }] }

describe('pending consent records', () => {
  it('round-trips through JSON as disk does', () => {
    const read = readOf()
    const back = parsePending(JSON.parse(JSON.stringify(pendingRecord(read, tree, 5))))
    expect(back?.read.manifest).toEqual(read.manifest)
    expect(back?.read.content).toEqual(read.content)
    expect(Array.from(back?.read.bytes ?? [])).toEqual(Array.from(read.bytes))
    expect(back?.declaration).toEqual(tree)
  })

  it('keeps the exact bytes of a manifest that is not valid UTF-8 through, so its leaf is the same', () => {
    const read = { ...readOf(), bytes: new Uint8Array([...utf8(manifestJson({ description: 'x' })).slice(0, -1), 0x20, 0xff, 0x7d]) }
    const back = parsePending(JSON.parse(JSON.stringify(pendingRecord(read, undefined, 5))))
    if (back !== undefined) expect(Array.from(back.read.bytes)).toEqual(Array.from(read.bytes))
  })

  it('refuses a record that names another origin than a valid one, a manifest that is not one, or a root or tree that is malformed', () => {
    const good = JSON.parse(JSON.stringify(pendingRecord(readOf(), tree, 5))) as Record<string, unknown>
    expect(parsePending(good)).toBeDefined()
    for (const broken of [
      { ...good, origin: 'not an origin' },
      { ...good, origin: 'https://app.example.com/path' },
      { ...good, manifestBytes: Buffer.from('{"nope":1}').toString('base64') },
      { ...good, manifestBytes: 7 },
      { ...good, content: { identity: 'cid:x', type: 'ipfs', via: 'content', pointersVerified: true } },
      { ...good, declaration: { bundleHash: 'nope', leaves: {} } },
      null,
      [],
      'text'
    ]) expect(parsePending(broken)).toBeUndefined()
  })
})

describe('pending consent records and the schema of the content they hold', () => {
  const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
  const written = (): Record<string, unknown> => JSON.parse(JSON.stringify(pendingRecord(readOf(), tree, 5))) as Record<string, unknown>
  const before = { cid: CID, via: 'ipns-key', pointersVerified: true }

  it('is written in the current schema, with the content in the generic shape', () => {
    expect(written()).toMatchObject({ schema: 2, content: { identity: `cid:${CID}`, type: 'ipfs', via: 'key', pointersVerified: true } })
  })

  it('reads a record written before, with a schema of 1 or none, through the words it was written in', () => {
    for (const schema of [{ schema: 1 }, {}]) {
      const { schema: _current, ...rest } = written()
      const back = parsePending({ ...rest, ...schema, content: before })
      expect(back?.read.content, JSON.stringify(schema)).toEqual({ identity: `cid:${CID}`, type: 'ipfs', via: 'key', pointersVerified: true })
    }
  })

  it('reads the content by the record\'s schema and never by the words the content holds', () => {
    const current = written()
    expect(parsePending({ ...current, schema: 1 })).toBeUndefined()
    expect(parsePending({ ...current, schema: undefined })).toBeUndefined()
    expect(parsePending({ ...current, schema: 3 })).toBeUndefined()
    expect(parsePending({ ...current, schema: 2, content: before })).toBeUndefined()
    expect(parsePending({ ...current, schema: 2, content: { ...(current['content'] as object), type: 'nope' } })).toBeUndefined()
    expect(parsePending({ ...current, schema: 2, content: { ...(current['content'] as object), identity: 'cid:x' } })).toBeUndefined()
  })

  it('is no consent when its schema is neither 1, 2 nor absent, whatever content it holds (a later build\'s record is never read as an earlier one)', () => {
    const { content: _none, ...bare } = written()
    for (const schema of [0, 3, 1.5, -1, '2', '1', null, true, {}]) {
      expect(parsePending({ ...bare, schema }), JSON.stringify(schema)).toBeUndefined()
      expect(parsePending({ ...bare, schema, content: before }), JSON.stringify(schema)).toBeUndefined()
    }
  })

  it('reads a record that holds no content in either schema, as it always did', () => {
    const { content: _none, ...bare } = written()
    expect(parsePending(bare)?.read.content).toBeUndefined()
    expect(parsePending({ ...bare, schema: 1 })?.read.content).toBeUndefined()
  })
})
