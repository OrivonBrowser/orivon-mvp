import { describe, expect, it } from 'vitest'
import type { Manifest } from '../../../contracts/index.js'
import type { ManifestAtRoot } from '../../../loader/fetch/manifest-at-root.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { ShownAt } from '../../../trust/name-binding.js'
import { placementOf } from '../site-home.js'
import type { HomeSource } from '../site-home.js'
import { shownAt } from '../shown-name.js'
import { buildSiteTrust, providerIdFor, web3Score, withProviderVerdict } from '../site-trust.js'
import type { NameEvidence } from '../../verifier/name-evidence.js'

// An evaluation that lists names counts at those names and at the content's own address, and
// reads no manifest (ADR-0147-a-web3-score-counts-only-at-the-names-its-evaluation-lists). One that lists none keeps the manifest (ADR-0056), which
// site-trust-binding.test.ts covers.

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const WAIT = 20
const LIVE = { kind: 'cid', value: CID } as const
const LISTED: ShownAt = { kind: 'name', name: 'listed.eth' }
const OTHER: ShownAt = { kind: 'name', name: 'other.eth' }

function judged (level: number, names: readonly string[]): ProviderVerdict {
  return { status: 'judged', provider: { name: 'P', address: 'x' }, evaluation: { id: `cid:${CID}`, name: 'Site', version: undefined, evaluated: '2026-10-05', trustlessity: { level, privacy: level === 4 }, summary: undefined, operations: [], connections: [], evidence: [], names } }
}

function liveTrust (origin: string): ReturnType<typeof buildSiteTrust> {
  const name: NameEvidence = { line: 'n', rows: [], loadedFrom: undefined, content: { source: 'live', cid: CID, pointersVerified: true }, nameProven: true }
  return buildSiteTrust(origin, null, false, undefined, undefined, 2_000, name)
}

function source (read: ManifestAtRoot): HomeSource & { rootReads: number } {
  const home = { rootReads: 0, manifestFor: async () => undefined, manifestAt: async () => { home.rootReads += 1; return read } }
  return home
}

const appNaming = (domain: string): ManifestAtRoot => ({ kind: 'app', bytes: new Uint8Array(), manifest: { orivonApiVersion: 0, id: 'a.b', name: 'A', version: '1.0.0', entry: 'index.html', capabilities: {}, domain } satisfies Manifest })

async function trustAt (origin: string, at: ShownAt, verdict: ProviderVerdict, read: ManifestAtRoot = { kind: 'website' }): Promise<{ trust: ReturnType<typeof withProviderVerdict>, reads: number }> {
  const src = source(read)
  const placement = await placementOf(src, origin, null, LIVE, verdict, at, WAIT)
  return { trust: withProviderVerdict(liveTrust(origin), verdict, placement), reads: src.rootReads }
}

describe('an evaluation that lists names', () => {
  const verdict = judged(4, ['listed.eth'])

  it('counts at a listed name', async () => {
    const { trust } = await trustAt('https://listed.eth', LISTED, verdict)
    expect(trust).toMatchObject({ displayedLevel: 4, judgedShown: true, judgedElsewhere: false, nameBinding: 'listed' })
    expect(web3Score(trust)).toMatchObject({ level: 4, judgedBy: 'P' })
  })

  it('counts nothing at an unlisted name pointing at the same files, and keeps the observed level', async () => {
    const { trust } = await trustAt('https://other.eth', OTHER, verdict)
    expect(trust).toMatchObject({ displayedLevel: 2, judgedShown: false, judgedElsewhere: true, nameBinding: 'unlisted' })
    expect(web3Score(trust)).toMatchObject({ level: 2, judgedBy: undefined, unscored: false })
  })

  it('counts at the content\'s own address, and nothing when the page is shown at no name', async () => {
    expect((await trustAt(`https://${CID}.ipfs.orivon`, { kind: 'own-address' }, verdict)).trust).toMatchObject({ displayedLevel: 4, nameBinding: 'own-address' })
    expect((await trustAt('https://x.ipns.orivon', { kind: 'unnamed' }, verdict)).trust).toMatchObject({ displayedLevel: 2, judgedElsewhere: true })
  })

  it('counts at a local origin in developer mode', async () => {
    expect((await trustAt('http://127.0.0.1:8875', { kind: 'developer-mode' }, verdict)).trust).toMatchObject({ displayedLevel: 4, nameBinding: 'developer-mode' })
  })

  it('reads no manifest, and a manifest naming another home changes nothing', async () => {
    const at = await trustAt('https://listed.eth', LISTED, verdict, appNaming('elsewhere.eth'))
    expect(at.reads).toBe(0)
    expect(at.trust).toMatchObject({ displayedLevel: 4, binding: 'not-applicable', homeDomain: undefined, homePending: false })
    expect((await trustAt('https://other.eth', OTHER, verdict, appNaming('other.eth'))).trust.displayedLevel).toBe(2)
  })

  it('shows the shield from the page\'s real origin: the shown name decides, not the provider id alone', async () => {
    const trust = liveTrust('https://listed.eth')
    const at = shownAt('https://listed.eth', providerIdFor(trust), false)
    expect(withProviderVerdict(trust, verdict, await placementOf(source({ kind: 'website' }), 'https://listed.eth', null, LIVE, verdict, at, WAIT)).displayedLevel).toBe(4)
    const elsewhere = liveTrust('https://evil.eth')
    const evil = shownAt('https://evil.eth', providerIdFor(elsewhere), false)
    expect(withProviderVerdict(elsewhere, verdict, await placementOf(source({ kind: 'website' }), 'https://evil.eth', null, LIVE, verdict, evil, WAIT)).displayedLevel).toBe(2)
  })
})

describe('an evaluation of Level 1 or 2 that lists names', () => {
  it.each([1, 2])('is this page\'s own account at a listed name, and another page\'s at an unlisted one (Level %i)', async (level) => {
    const verdict = judged(level, ['listed.eth'])
    expect((await trustAt('https://listed.eth', LISTED, verdict)).trust).toMatchObject({ displayedLevel: 2, judgedShown: false, judgedElsewhere: false, nameBinding: 'listed' })
    const elsewhere = (await trustAt('https://other.eth', OTHER, verdict)).trust
    expect(elsewhere).toMatchObject({ displayedLevel: 2, judgedShown: false, judgedElsewhere: true, nameBinding: 'unlisted' })
    expect(web3Score(elsewhere)).toMatchObject({ level: 2, judgedBy: undefined, unscored: false })
  })
})

describe('an evaluation that lists names this client cannot use', () => {
  const unusable = (): ProviderVerdict => {
    const verdict = judged(4, [])
    return verdict.status === 'judged' ? { ...verdict, evaluation: { ...verdict.evaluation, namesUnusable: true } } : verdict
  }

  it('counts at no name, and reads no manifest, for manifest-less content', async () => {
    const { trust, reads } = await trustAt('https://attacker.eth', { kind: 'name', name: 'attacker.eth' }, unusable())
    expect(reads).toBe(0)
    expect(trust).toMatchObject({ displayedLevel: 2, judgedShown: false, judgedElsewhere: true, nameBinding: 'unlisted' })
  })

  it('still counts at the content\'s own address', async () => {
    expect((await trustAt(`https://${CID}.ipfs.orivon`, { kind: 'own-address' }, unusable())).trust).toMatchObject({ displayedLevel: 4, nameBinding: 'own-address' })
  })
})

describe('an evaluation that lists no names', () => {
  const verdict = judged(4, [])

  it('keeps the manifest\'s domain: counted where it names this host, not elsewhere', async () => {
    const bound = await trustAt('https://app.eth', { kind: 'name', name: 'app.eth' }, verdict, appNaming('app.eth'))
    expect(bound.reads).toBe(1)
    expect(bound.trust).toMatchObject({ displayedLevel: 4, binding: 'bound', nameBinding: undefined })
    const elsewhere = await trustAt('https://evil.eth', { kind: 'name', name: 'evil.eth' }, verdict, appNaming('app.eth'))
    expect(elsewhere.trust).toMatchObject({ displayedLevel: 2, judgedElsewhere: true, binding: 'other-home', homeDomain: 'app.eth' })
  })

  it('counts content with no manifest wherever it is shown', async () => {
    expect((await trustAt('https://any.eth', { kind: 'name', name: 'any.eth' }, verdict)).trust.displayedLevel).toBe(4)
  })

  it('counts a local origin in developer mode, without reading a manifest', async () => {
    const at = await trustAt('http://127.0.0.1:8875', { kind: 'developer-mode' }, verdict, appNaming('app.eth'))
    expect(at.reads).toBe(0)
    expect(at.trust).toMatchObject({ displayedLevel: 4, nameBinding: 'developer-mode' })
  })
})

describe('a verdict that is not a judgement', () => {
  it('leaves no name binding and counts nothing', async () => {
    for (const verdict of [{ status: 'off' }, { status: 'no-score', provider: { name: 'P', address: 'x' } }] as const) {
      expect((await trustAt('https://listed.eth', LISTED, verdict)).trust).toMatchObject({ displayedLevel: 2, nameBinding: undefined, judgedShown: false })
    }
  })
})
