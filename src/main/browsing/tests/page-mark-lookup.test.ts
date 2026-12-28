import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPageScoreLookup, PAGE_LOOKUP_CAPACITY } from '../page-score-lookup.js'
import type { PageScoreDeps } from '../page-score-lookup.js'
import { identifierOf } from '../page-mark.js'
import { askedOutcome, cardOf, resultOf, wordsOf } from '../../marks/mark-display.js'
import { bucketOf } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import { parseMarks } from '../../../trust/provider-marks.js'
import type { ProviderMarks } from '../../../trust/provider-marks.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { SWARM_PROTOCOL_DECLARATION } from '../../../packages/swarm/integration/declaration.js'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { claimPackageSchemes } from '../../verifier/tests/package-claims.js'
import { ownContentOfAddressHost, spellingOfThePackages } from './scheme-spelling.test-helpers.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const BASE = 'http://127.0.0.1:7860/score'
// The package that serves ipfs:// has its rows in the registry, as in a running browser.
let release: (() => void) | undefined
beforeEach(() => { release = claimPackageSchemes(IPFS_DECLARATION) })
afterEach(() => { release?.() })

const CID = 'bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q'
const ETH_CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const CALLER = 'http://127.0.0.1:5001'
const BUNDLE = `sha256:${'ab'.repeat(32)}`

const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })
const descriptor = { standard: SCORE_STANDARD, name: 'Test provider', bucketHexChars: 2 }

interface EntryExtras { readonly names?: readonly string[], readonly mark?: string, readonly warnings?: ReadonlyArray<{ kind: string }> }

const provided = (id: string, level: number, extras: EntryExtras = {}): Record<string, FetchedJson> => ({
  [`${BASE}/provider.json`]: ok(descriptor),
  [`${BASE}/website/${bucketOf(id, 2)}.json`]: ok({
    standard: SCORE_STANDARD, subject: 'website', bucket: bucketOf(id, 2), entries: [{ id, name: 'Site', evaluated: '2026-10-03', trustlessity: { level }, ...extras }]
  })
})

const MARKS: ProviderMarks = (() => {
  const parsed = parseMarks({
    standard: SCORE_STANDARD, subject: 'marks', updated: '2026-11-01',
    marks: [
      { id: 'web3', restyles: 'web3', label: 'Web3', tone: '#7c3aed', ink: { light: '#4c1d95', dark: '#ddd6fe' } },
      { id: 'audited', label: 'Audited', tone: '#0369a1', ink: { light: '#0c4a6e', dark: '#bae6fd' } }
    ]
  })
  if (parsed.kind !== 'ok') throw new Error('the fixture marks must parse')
  return parsed.marks
})()

function harness (files: Record<string, FetchedJson>, over: Partial<PageScoreDeps> = {}): { lookup: ReturnType<typeof createPageScoreLookup>, asked: string[] } {
  const asked: string[] = []
  const lookup = createPageScoreLookup({
    sources: () => [{ id: 'builtin:test', name: 'Test', address: BASE }],
    mixOn: () => true,
    isDevEthName: () => false,
    fetchJson: async (url) => { asked.push(url); return files[url] ?? { kind: 'missing' } },
    resolveNameContent: async (host) => host === 'scored.eth' ? ETH_CID : ownContentOfAddressHost(host),
    canonicalName: spellingOfThePackages().spell,
    manifestAt: async () => ({ kind: 'website' }),
    marksFor: () => ({ marks: MARKS, pending: false }),
    ...over
  })
  return { lookup, asked }
}

describe('identifierOf', () => {
  it('reads the five website identifier types and takes a sha256 whole, as a bundle hash is written', () => {
    expect(identifierOf(`cid:${CID}`)).toEqual({ kind: 'cid', value: CID })
    expect(identifierOf(BUNDLE)).toEqual({ kind: 'bundle-hash', value: BUNDLE })
    expect(identifierOf(`btih:${'1'.repeat(40)}`)?.kind).toBe('btih')
  })

  it('leaves an address alone', () => {
    expect(identifierOf(`ipfs://${CID}`)).toBeUndefined()
    expect(identifierOf('https://vitalik.eth')).toBeUndefined()
    expect(identifierOf('vitalik.eth')).toBeUndefined()
  })
})

describe('createPageScoreLookup.markFor', () => {
  it('answers the level the lead provider judged, its name and its look, and counts an ipfs:// address at its own address', async () => {
    const h = harness(provided(`cid:${CID}`, 4, { mark: 'audited' }))
    const mark = await h.lookup.markFor(CALLER, `ipfs://${CID}/index.html`)
    expect(mark).toMatchObject({ why: 'judged', level: 4, provider: 'Test provider', warnings: [] })
    expect(mark.look?.by).toBe('Test provider')
    expect(mark.look?.graded?.tone).toBe('#7c3aed')
    expect(mark.look?.added?.label).toBe('Audited')
  })

  it('asks as a cid: identifier asks, and a sha256: bundle hash, by the identifier alone', async () => {
    const h = harness({ ...provided(`cid:${CID}`, 3), ...provided(BUNDLE, 4, { names: ['site.eth'] }) })
    expect(await h.lookup.markFor(CALLER, `cid:${CID}`)).toMatchObject({ why: 'judged', level: 3 })
    expect(await h.lookup.markFor(CALLER, BUNDLE)).toMatchObject({ why: 'judged', level: 4 })
  })

  it('counts the verdict of an identifier that is not a content id whether or not the evaluation lists names, since no name can borrow it', async () => {
    const arw = `arw:${'A'.repeat(43)}`
    const h = harness({ ...provided(BUNDLE, 4), ...provided(arw, 3) })
    expect(await h.lookup.markFor(CALLER, BUNDLE)).toMatchObject({ why: 'judged', level: 4 })
    expect(await h.lookup.markFor(CALLER, arw)).toMatchObject({ why: 'judged', level: 3 })
  })

  it('is neutral for every failure, and says why for the report alone', async () => {
    const none = harness({}, { sources: () => [] })
    expect(await none.lookup.markFor(CALLER, `ipfs://${CID}`)).toMatchObject({ why: 'no-provider', level: null, provider: null })
    expect(none.asked).toEqual([])

    const h = harness(provided(`cid:${CID}`, 3))
    expect(await h.lookup.markFor(CALLER, 'https://example.org')).toMatchObject({ why: 'names-nothing', level: null })
    expect(await h.lookup.markFor(CALLER, 'sha256:nothex')).toMatchObject({ why: 'names-nothing' })
    expect(await h.lookup.markFor(CALLER, 'ghost.eth')).toMatchObject({ why: 'names-nothing' })
    expect(await h.lookup.markFor(CALLER, `ipfs://${ETH_CID}`)).toMatchObject({ why: 'not-judged', level: null })
  })

  it('is neutral for a judged level that does not count at the name asked about, and still carries a warning', async () => {
    const id = `cid:${ETH_CID}`
    const h = harness(provided(id, 4, { names: ['other.eth'], warnings: [{ kind: 'phishing' }] }))
    const mark = await h.lookup.markFor(CALLER, 'https://scored.eth')
    expect(mark).toMatchObject({ why: 'not-counted', level: null, provider: null })
    expect(mark.warnings).toEqual([{ by: 'Test provider', kind: 'phishing' }])
  })

  it('carries the warnings any provider gave a judged subject', async () => {
    const h = harness(provided(`cid:${CID}`, 3, { warnings: [{ kind: 'drainer' }] }))
    expect((await h.lookup.markFor(CALLER, `ipfs://${CID}`)).warnings).toEqual([{ by: 'Test provider', kind: 'drainer' }])
  })

  it('keeps the name the provider gives for the page to read, and says it is self-named where the browser draws it', async () => {
    const files = provided(`cid:${CID}`, 3, { mark: 'audited', warnings: [{ kind: 'drainer' }] })
    files[`${BASE}/provider.json`] = ok({ ...descriptor, name: 'Orivon' })
    const mark = await harness(files).lookup.markFor(CALLER, `ipfs://${CID}`)
    const shown = 'Orivon (as it names itself)'
    expect(mark).toMatchObject({ provider: 'Orivon', shownProvider: shown, warnings: [{ by: shown, kind: 'drainer' }] })
    expect(mark.look?.by).toBe(shown)
    expect(resultOf(mark).provider).toBe('Orivon')
    expect(cardOf(CID, CALLER, true, askedOutcome(mark), false).provider).toBe(shown)
    expect(wordsOf(mark)).toContain(`by ${shown}`)
  })

  it('draws with Orivon\'s own marks when the provider publishes none', async () => {
    const h = harness(provided(`cid:${CID}`, 2), { marksFor: () => ({ marks: undefined, pending: false }) })
    const mark = await h.lookup.markFor(CALLER, `ipfs://${CID}`)
    expect(mark).toMatchObject({ why: 'judged', level: 2, look: undefined })
  })

  it('shares the allowance with websiteScore and rejects limit past it', async () => {
    const h = harness(provided(`cid:${CID}`, 3), { now: () => 0 })
    for (let calls = 0; calls < PAGE_LOOKUP_CAPACITY; calls += 1) await h.lookup.websiteScore(CALLER, `ipfs://${CID}`)
    await expect(h.lookup.markFor(CALLER, `ipfs://${CID}`)).rejects.toMatchObject({ code: 'limit' })
  })

  it('asks through the tunnel of the page that draws it, proving no name and reading no manifest, and nothing for a page whose way cannot be told', async () => {
    const files = provided(`cid:${CID}`, 3)
    const asked: Array<string | undefined> = []
    const looked: string[] = []
    const h = harness(files, {
      fetchJson: async (url, _origin, tunnel) => { asked.push(tunnel); return files[url] ?? { kind: 'missing' } },
      resolveNameContent: async (host) => { looked.push(host); return ownContentOfAddressHost(host) },
      manifestAt: async (origin) => { looked.push(origin); return { kind: 'website' } }
    })
    expect(await h.lookup.markFor(CALLER, `ipfs://${CID}`, 'unknown')).toMatchObject({ why: 'not-judged' })
    expect(asked).toEqual([])
    await h.lookup.markFor(CALLER, `ipfs://${CID}`, 'socks5')
    await h.lookup.markFor(CALLER, 'ipfs://scored.eth', 'socks5')
    expect(new Set(asked)).toEqual(new Set(['socks5']))
    expect(looked).toEqual([])
  })

  it('asks a provider only for the bucket of a subject, never the subject', async () => {
    const h = harness(provided(`cid:${CID}`, 3))
    await h.lookup.markFor(CALLER, `ipfs://${CID}`)
    expect(h.asked).toEqual([`${BASE}/provider.json`, `${BASE}/website/${bucketOf(`cid:${CID}`, 2)}.json`])
  })
})

describe('createPageScoreLookup.markFor -- a cid: subject stands for the content at the origin of the scheme that spells it', () => {
  const reads: Array<{ origin: string, cid: string }> = []
  const reading = { manifestAt: async (origin: string, cid: string) => { reads.push({ origin, cid }); return { kind: 'website' as const } } }
  afterEach(() => { reads.length = 0 })

  it('is an IPFS content id at its ipfs origin and a Swarm one at its bzz origin, where each is claimed', async () => {
    release?.()
    release = claimPackageSchemes(IPFS_DECLARATION, SWARM_PROTOCOL_DECLARATION)
    const swarmCid = referenceCid('cd'.repeat(32))
    const h = harness({ ...provided(`cid:${CID}`, 3), ...provided(`cid:${swarmCid}`, 4) }, reading)
    expect(await h.lookup.markFor(CALLER, `cid:${CID}`)).toMatchObject({ why: 'judged', level: 3 })
    expect(await h.lookup.markFor(CALLER, `cid:${swarmCid}`)).toMatchObject({ why: 'judged', level: 4 })
    expect(reads).toEqual([{ origin: `https://${CID}.ipfs.orivon`, cid: CID }, { origin: `https://${swarmCid}.bzz.orivon`, cid: swarmCid }])
  })

  it('has no origin for a Swarm content id while no integration serves Swarm, and no manifest is read for it', async () => {
    const swarmCid = referenceCid('cd'.repeat(32))
    const h = harness(provided(`cid:${swarmCid}`, 4), reading)
    expect(await h.lookup.markFor(CALLER, `cid:${swarmCid}`)).toMatchObject({ why: 'judged', level: 4 })
    expect(reads).toEqual([])
  })
})
