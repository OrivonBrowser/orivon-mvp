import { describe, expect, it, vi } from 'vitest'
import { APP } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { LoadResult, LoadUpdateAvailable } from '../../../loader/index.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import type { PinRecord } from '../../../broker/policy/pin.js'
import { recordedResolverName } from '../../verifier/name-evidence.js'
import type { HeldRowOf, NodeRowOf } from '../../verifier/name-evidence.js'
import { createAppUpdates } from '../app-updates.js'
import type { AppUpdatesDeps, OfferedVerdict, UpdateOffer, UpdatePrompts } from '../app-updates.js'
import { fakeBroker, fakeLoader, grant, installedResult, manifestWith, manifestWithCapabilities } from './app-install.test-helpers.js'

// An installed app's name moved: the offer is judged verified or not, the
// person is asked, and only a yes (or a confirmed Trust & Force) fetches and
// installs it. Every tab on the origin is covered the moment the person says yes, then reloads under the cover.

const FROM = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const TO = 'bafybeifnx3u22ngv4ygpnj32qkwzrpgizw4i7e3swp4v6am5piiih3ude4'
const LATER = 'bafybeibwzifw52ttrkqlikfzext5akxu7lz4xiwjgwzmqcpdzmp3n5vnbe'
const HOST = 'app.example'

const PIN: PinRecord = { schema: 1, origin: APP, bundleHash: 'sha256:' + 'a'.repeat(64), assets: [], version: '1.0.0', pinnedAt: 0, content: { identity: `cid:${FROM}`, type: 'ipfs', via: 'content', pointersVerified: true } }

function judged (level: number, names: readonly string[] = []): ProviderVerdict {
  return { status: 'judged', provider: { name: 'P', address: 'x' }, evaluation: { id: 'cid:x', name: 'App', version: undefined, evaluated: '2026-10-05', trustlessity: { level, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names } }
}

function available (overrides: Partial<LoadUpdateAvailable> = {}): LoadUpdateAvailable {
  return { outcome: 'update-available', canonicalOrigin: APP, fromCid: FROM, toCid: TO, manifest: { ...manifestWith('1.0.1'), domain: HOST }, pointersVerified: true, ...overrides }
}

interface Rig {
  readonly updates: ReturnType<typeof createAppUpdates>
  readonly prompts: { [K in keyof UpdatePrompts]: ReturnType<typeof vi.fn> }
  readonly loader: ReturnType<typeof fakeLoader>
  readonly reloaded: string[]
  /** The order things happened in: 'confirm', 'cover', 'apply', then 'reload' or 'end', and 'failed'. */
  readonly events: string[]
  readonly covered: UpdateOffer[]
  readonly changes: number[]
  readonly capabilityPrompt: ReturnType<typeof vi.fn>
}

function rig (options: {
  verdict?: OfferedVerdict
  applied?: LoadResult
  quiet?: ReadonlyArray<{ cid: string, verified: boolean }>
  verified?: Partial<{ yes: boolean, quiet: boolean }> | null
  notice?: Partial<{ quiet: boolean }> | null
  force?: boolean
  persist?: boolean
  floor?: string | undefined
  applying?: Promise<void>
  nodeRowOf?: NodeRowOf
  heldRowOf?: HeldRowOf
  /** The pin the loader holds for the app; the default is a pin of an address that is the content's own hash. */
  pin?: PinRecord
  /** Filled with every identifier a verdict is asked under, in order. */
  asked?: (string | undefined)[]
  /** Filled with the origin each of those questions leaves as. */
  askedAs?: string[]
} = {}): Rig {
  const events: string[] = []
  const manifest = { ...manifestWith('1.0.1'), domain: HOST }
  const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, {
    pinFor: async () => options.pin ?? PIN,
    applyUpdate: async () => { events.push('apply'); await options.applying; return options.applied ?? { outcome: 'needs-reconsent', canonicalOrigin: APP, manifest, tree: { root: 'sha256:' + 'b'.repeat(64), assets: [] }, entries: [], declaration: undefined, content: { identity: `cid:${TO}`, type: 'ipfs', via: 'content', pointersVerified: true } } },
    installFetched: async () => installedResult(manifest) as never,
    quietOffers: async () => ({ quiet: options.quiet ?? [] })
  })
  loader.installFetched.mockResolvedValue(installedResult(manifest))
  const prompts = {
    verified: vi.fn(async () => options.verified === null ? null : { yes: false, quiet: false, ...options.verified }),
    notice: vi.fn(async () => options.notice === null ? null : { quiet: false, ...options.notice }),
    confirmForce: vi.fn(async () => { events.push('confirm'); return options.force ?? false }),
    failed: vi.fn(async () => { events.push('failed') })
  }
  const reloaded: string[] = []
  const covered: UpdateOffer[] = []
  const changes: number[] = []
  const capabilityPrompt = vi.fn(async () => true)
  const deps: AppUpdatesDeps = {
    outcome: { broker: fakeBroker({ versionFloor: options.floor ?? '1.0.0', grants: [grant()] }), loader, capabilityPrompt },
    // As the providers' client answers an identifier there is none for: nothing is assessable.
    verdictFor: async (id, origin) => { options.asked?.push(id); options.askedAs?.push(origin); return id === undefined ? { status: 'not-assessable', address: 'x' } : options.verdict ?? judged(3) },
    prompts,
    coverTabs: (origin, offer) => {
      events.push('cover')
      covered.push(offer)
      let settled = false
      return {
        end: () => { if (!settled) { settled = true; events.push('end') } },
        reloadThenEnd: () => { if (!settled) { settled = true; events.push('reload'); reloaded.push(origin) } }
      }
    },
    persistQuiet: options.persist ?? true,
    ...(options.nodeRowOf === undefined ? {} : { resolverWordsOf: (resolver) => recordedResolverName(resolver, options.heldRowOf ?? (() => undefined), options.nodeRowOf as NodeRowOf) })
  }
  const updates = createAppUpdates(deps)
  updates.onChange(() => { changes.push(changes.length) })
  return { updates, prompts, loader, reloaded, events, covered, changes, capabilityPrompt }
}

describe('an update a provider warns about', () => {
  it('is offered as unverified, with the warnings on the offer', async () => {
    const warnings = [{ by: 'Other', kind: 'drainer' }] as never
    const r = rig({ verdict: { ...judged(3, [HOST]), warnings } })
    await r.updates.offered(available())
    expect(r.prompts.verified).not.toHaveBeenCalled()
    expect(r.updates.pending(APP)).toMatchObject({ verified: false, reasons: ['warned'], warnings })
  })
})

describe('the verdict on the version in use', () => {
  const FOLLOWED_PIN: PinRecord = { ...PIN, content: { identity: `cid:${FROM}`, type: 'bzz', via: 'content', pointersVerified: true, followed: true } }

  it('is asked under the pin\'s content id when its address is the content\'s own hash', async () => {
    const asked: (string | undefined)[] = []
    await rig({ asked }).updates.offered(available())
    expect(asked).toEqual([`cid:${TO}`, `cid:${FROM}`])
  })

  it('is asked under the hash of the bundle the pin kept when its address follows content to versions of its own, never under the address\'s id', async () => {
    const asked: (string | undefined)[] = []
    await rig({ asked, pin: FOLLOWED_PIN }).updates.offered(available())
    expect(asked).toEqual([`cid:${TO}`, FOLLOWED_PIN.bundleHash])
    expect(asked).not.toContain(`cid:${FROM}`)
  })
})

describe('the verdict on an offered version of content that moves under one identity', () => {
  it('is asked under the content id the reader named while its word counts', async () => {
    const asked: (string | undefined)[] = []
    const r = rig({ asked })
    await r.updates.offered(available({ followed: true, scored: TO }))
    expect(asked).toEqual([`cid:${TO}`, `cid:${FROM}`])
    expect(r.updates.pending(APP)).toMatchObject({ toCid: TO, verified: true, level: 3 })
  })

  it('is asked under nothing, and is never verified, when the reader\'s word does not count, or names another content than the offer', async () => {
    for (const offer of [available({ followed: true }), available({ followed: true, scored: FROM })]) {
      const asked: (string | undefined)[] = []
      const r = rig({ asked })
      await r.updates.offered(offer)
      expect(asked[0]).toBeUndefined()
      expect(r.updates.pending(APP)).toMatchObject({ toCid: TO, verified: false })
      expect(r.updates.pending(APP)?.level).toBeUndefined()
    }
  })
})

describe('a verified update', () => {
  it('asks, and Yes installs it, reloads every tab on the origin and clears the offer', async () => {
    const r = rig({ verified: { yes: true } })
    await r.updates.offered(available())
    expect(r.prompts.verified).toHaveBeenCalledTimes(1)
    expect(r.loader.applyUpdate).toHaveBeenCalledWith(APP, TO, expect.anything())
    expect(r.loader.installFetched).toHaveBeenCalledTimes(1)
    expect(r.reloaded).toEqual([APP])
    expect(r.updates.pending(APP)).toBeUndefined()
    expect(r.changes.length).toBeGreaterThan(0)
  })

  it('is verified by a listed name even when the manifest names another home', async () => {
    const r = rig({ verdict: judged(3, [HOST]) })
    await r.updates.offered(available({ manifest: { ...manifestWith('1.0.1'), domain: 'other.example' } }))
    expect(r.updates.pending(APP)).toMatchObject({ verified: true, shownName: HOST, newDomain: 'other.example' })
  })

  it('asks the provider about both contents as the app\'s own requests leave: with its origin', async () => {
    const askedAs: string[] = []
    await rig({ askedAs }).updates.offered(available())
    expect(askedAs).toEqual([APP, APP])
  })

  it('reports the offer as verified, with its versions and level', async () => {
    const r = rig()
    await r.updates.offered(available())
    expect(r.updates.pending(APP)).toMatchObject({ toCid: TO, fromVersion: '1.0.0', toVersion: '1.0.1', verified: true, level: 3 })
  })

  it('carries the text record the name was installed from into the offer, and none for the owner\'s contenthash', async () => {
    const r = rig({ verified: { yes: true } })
    await r.updates.offered(available({ record: 'ipfs' }))
    expect(r.prompts.verified).toHaveBeenCalledWith(expect.objectContaining({ record: 'ipfs' }), undefined)
    const owner = rig()
    await owner.updates.offered(available())
    expect(owner.updates.pending(APP)).not.toHaveProperty('record')
  })

  it('Not now keeps the offer, applies nothing, and is not asked again this run', async () => {
    const r = rig({ verified: { yes: false } })
    await r.updates.offered(available())
    await r.updates.offered(available())
    expect(r.prompts.verified).toHaveBeenCalledTimes(1)
    expect(r.loader.applyUpdate).not.toHaveBeenCalled()
    expect(r.updates.pending(APP)).toBeDefined()
  })

  it('still asks about a capability the update widens', async () => {
    const widened = { ...manifestWithCapabilities('1.0.1'), domain: HOST }
    const r = rig({
      verified: { yes: true },
      applied: { outcome: 'needs-capability-prompt', canonicalOrigin: APP, manifest: widened, tree: { root: 'sha256:' + 'b'.repeat(64), assets: [] }, entries: [], declaration: undefined, content: undefined, requestedPatterns: { 'tcp.connect': ['api.example.com:443'] } }
    })
    r.loader.installFetched.mockResolvedValue(installedResult(widened))
    await r.updates.offered(available({ manifest: widened }))
    expect(r.capabilityPrompt).toHaveBeenCalledTimes(1)
  })

  it('keeps the offer when the tab left, and asks again on the next visit', async () => {
    const r = rig({ verified: null })
    await r.updates.offered(available())
    await r.updates.offered(available())
    expect(r.prompts.verified).toHaveBeenCalledTimes(2)
    expect(r.loader.keepQuiet).not.toHaveBeenCalled()
    expect(r.updates.pending(APP)).toBeDefined()
  })

  it('keeps the offer and says why when the download failed', async () => {
    const r = rig({ verified: { yes: true }, applied: { outcome: 'rejected', reason: 'the gateway did not answer' } })
    await r.updates.offered(available())
    expect(r.prompts.failed).toHaveBeenCalledWith(expect.objectContaining({ origin: APP }), 'the gateway did not answer', undefined)
    expect(r.updates.pending(APP)).toBeDefined()
    expect(r.reloaded).toEqual([])
  })

  it('drops the offer when the name moved again, since a later check makes a fresh one', async () => {
    const r = rig({ verified: { yes: true }, applied: { outcome: 'rejected', reason: 'moved again', movedAgain: true } })
    await r.updates.offered(available())
    expect(r.updates.pending(APP)).toBeUndefined()
  })

  it('records the tick against the verified question when the person says Not now', async () => {
    const r = rig({ verified: { yes: false, quiet: true } })
    await r.updates.offered(available())
    expect(r.loader.keepQuiet).toHaveBeenCalledWith(APP, { cid: TO, verified: true })
  })

  it('is not asked about at all after a tick in an earlier run, and the key still has the offer', async () => {
    const r = rig({ quiet: [{ cid: TO, verified: true }] })
    await r.updates.offered(available())
    expect(r.prompts.verified).not.toHaveBeenCalled()
    expect(r.updates.pending(APP)).toBeDefined()
  })

  it('keeps a tick in memory only in a private session', async () => {
    const r = rig({ verified: { yes: false, quiet: true }, persist: false })
    await r.updates.offered(available())
    expect(r.loader.keepQuiet).not.toHaveBeenCalled()
    await r.updates.offered(available())
    expect(r.prompts.verified).toHaveBeenCalledTimes(1)
  })
})

describe('an update that is not verified', () => {
  it('only tells the person, with the reason, and never applies', async () => {
    const r = rig({ verdict: { status: 'no-score', provider: { name: 'P', address: 'x' } } })
    await r.updates.offered(available())
    expect(r.prompts.verified).not.toHaveBeenCalled()
    expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ verified: false, reasons: ['no-score'] }), undefined)
    expect(r.loader.applyUpdate).not.toHaveBeenCalled()
  })

  it.each([
    ['a version no newer than the floor', { floor: '1.0.1' }, 'not-newer'],
    ['a manifest naming another domain', { offer: { manifest: { ...manifestWith('1.0.1'), domain: 'other.example' } } }, 'other-home'],
    ['a name proven only through DNS', { offer: { pointersVerified: false } }, 'unproven-name']
  ] as const)('is a notice for %s', async (_label, setup, reason) => {
    const r = rig({ floor: 'floor' in setup ? setup.floor : undefined })
    await r.updates.offered(available('offer' in setup ? setup.offer : {}))
    expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ reasons: [reason] }), undefined)
    expect(r.prompts.verified).not.toHaveBeenCalled()
  })

  it('is a notice that says which name is missing when the evaluation lists other names, whatever the manifest names', async () => {
    const r = rig({ verdict: judged(3, ['other.example']) })
    await r.updates.offered(available())
    expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ reasons: ['not-listed'], shownName: HOST, newDomain: HOST }), undefined)
    expect(r.prompts.verified).not.toHaveBeenCalled()
  })

  it('names the node that said where the name points when it cannot prove its answers', async () => {
    const r = rig({})
    await r.updates.offered(available({ pointersVerified: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } }))
    expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ reasons: ['unproven-name'], unprovenBy: 'dRPC' }), undefined)
  })

  // The offer names who said where the name points as a held question and a name line do (`recordedResolverName`): for a name resolver of the build, the nodes it read through, else the resolver as the build names it; for an installed one, its own name.
  describe('a name resolver that said where the name points', () => {
    const nodes = new Map([['nabc', { row: 'https://node.example#node', name: 'Chain node' }], ['ndef', { row: 'https://other.example#node', name: 'Other node' }]])
    const ENS = 'https://ens.example#ens'
    const INSTALLED = 'https://installed.example#names'
    const heldRowOf: HeldRowOf = (row) => row === ENS ? { row, name: "Orivon's ENS resolver", carried: true } : row === INSTALLED ? { row, name: 'Names (installed resolver)', carried: false } : undefined
    const said = (resolver: NonNullable<LoadUpdateAvailable['resolver']>): LoadUpdateAvailable => available({ pointersVerified: false, resolver })

    it('names the nodes its reads went through, once each, and not the resolver, when the build carries it', async () => {
      const r = rig({ nodeRowOf: (handle) => nodes.get(handle), heldRowOf })
      await r.updates.offered(said({ row: ENS, provider: "Orivon's ENS resolver (installed resolver)", proven: false, provedBy: ['nabc', 'ndef', 'nabc', 'ngone'] }))
      expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ reasons: ['unproven-name'], unprovenBy: 'Chain node and Other node' }), undefined)
    })

    it('names the resolver as the build names it, with no mark of an installed one, when no node it read through is known', async () => {
      const r = rig({ nodeRowOf: (handle) => nodes.get(handle), heldRowOf })
      await r.updates.offered(said({ row: ENS, provider: "Orivon's ENS resolver (installed resolver)", proven: false, provedBy: ['ngone'] }))
      expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ unprovenBy: "Orivon's ENS resolver" }), undefined)
    })

    it('names an installed resolver by its own name, with its mark, and never as the nodes it read through or as the build\'s', async () => {
      const r = rig({ nodeRowOf: (handle) => nodes.get(handle), heldRowOf })
      await r.updates.offered(said({ row: INSTALLED, provider: 'Names (installed resolver)', proven: false, provedBy: ['nabc'] }))
      expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ unprovenBy: 'Names (installed resolver)' }), undefined)
    })

    it('names the resolver as it is when the offer holds no node and the browser knows none', async () => {
      const r = rig()
      await r.updates.offered(said({ row: ENS, provider: "Orivon's ENS resolver", proven: false, provedBy: ['nabc'] }))
      expect(r.prompts.notice).toHaveBeenCalledWith(expect.objectContaining({ unprovenBy: "Orivon's ENS resolver" }), undefined)
    })

    it('names nobody for a word it proved', async () => {
      const r = rig({ verdict: judged(3, [HOST]), nodeRowOf: (handle) => nodes.get(handle), heldRowOf })
      await r.updates.offered(available({ resolver: { row: ENS, provider: "Orivon's ENS resolver", proven: true, provedBy: ['nabc'] } }))
      expect(r.updates.pending(APP)?.unprovenBy).toBeUndefined()
    })
  })

  it('a tick on the notice never silences the question the same CID becomes once it is verified', async () => {
    const quiet = rig({ verdict: { status: 'off' }, notice: { quiet: true } })
    await quiet.updates.offered(available())
    expect(quiet.loader.keepQuiet).toHaveBeenCalledWith(APP, { cid: TO, verified: false })
    const later = rig({ quiet: [{ cid: TO, verified: false }] })
    await later.updates.offered(available())
    expect(later.prompts.verified).toHaveBeenCalledTimes(1)
  })

  it('applies only through Trust & Force, and only after the confirmation, which lists what carries over', async () => {
    const r = rig({ verdict: { status: 'off' }, force: true })
    await r.updates.offered(available())
    expect(await r.updates.apply(APP, TO)).toEqual({ ok: true })
    expect(r.prompts.confirmForce).toHaveBeenCalledWith(expect.objectContaining({ toCid: TO }), expect.arrayContaining([expect.stringMatching(/api\.example\.com/)]), undefined)
    expect(r.reloaded).toEqual([APP])
  })

  it('does nothing when the person does not confirm Trust & Force', async () => {
    const r = rig({ verdict: { status: 'off' }, force: false })
    await r.updates.offered(available())
    expect(await r.updates.apply(APP, TO)).toEqual({ ok: false, reason: 'declined' })
    expect(r.loader.applyUpdate).not.toHaveBeenCalled()
    expect(r.updates.pending(APP)).toBeDefined()
  })
})

describe('a question left open', () => {
  it('does not hold the origin\'s queue: the key\'s apply goes through while the question waits', async () => {
    const r = rig({ verified: { yes: false } })
    r.prompts.verified.mockImplementation(async () => await new Promise(() => {}))
    void r.updates.offered(available())
    await vi.waitFor(() => { expect(r.prompts.verified).toHaveBeenCalledTimes(1) })
    expect(await r.updates.apply(APP, TO)).toEqual({ ok: true })
    expect(r.reloaded).toEqual([APP])
  })

  it('is not asked a second time by a check that finds the same move meanwhile', async () => {
    const r = rig()
    r.prompts.verified.mockImplementation(async () => await new Promise(() => {}))
    void r.updates.offered(available())
    await vi.waitFor(() => { expect(r.prompts.verified).toHaveBeenCalledTimes(1) })
    await r.updates.offered(available())
    expect(r.prompts.verified).toHaveBeenCalledTimes(1)
  })

  it('may be answered Yes while the task that started it still holds the queue', async () => {
    const { outsideOriginQueue, withOriginQueue } = await import('../origin-queue.js')
    const r = rig({ verified: { yes: true } })
    let started: Promise<void> | undefined
    await withOriginQueue(APP, async () => { started = outsideOriginQueue(async () => { await r.updates.offered(available()) }) })
    await started
    expect(r.reloaded).toEqual([APP])
  })
})

describe('a confirmation or a failure notice left open', () => {
  it('lets another task of the origin run while Trust & Force waits for its answer, then applies once answered', async () => {
    const { withOriginQueue } = await import('../origin-queue.js')
    const r = rig({ verdict: { status: 'off' } })
    let answer: (yes: boolean) => void = () => {}
    r.prompts.confirmForce.mockImplementation(async () => await new Promise<boolean>((resolve) => { answer = resolve }))
    await r.updates.offered(available())
    const applying = r.updates.apply(APP, TO)
    await vi.waitFor(() => { expect(r.prompts.confirmForce).toHaveBeenCalledTimes(1) })
    expect(await withOriginQueue(APP, async () => 'ran')).toBe('ran')
    expect(r.loader.applyUpdate).not.toHaveBeenCalled()
    answer(true)
    expect(await applying).toEqual({ ok: true })
    expect(r.reloaded).toEqual([APP])
  })

  it('refuses the confirmed update when the pending offer moved to another CID while the person decided', async () => {
    const r = rig({ verdict: { status: 'off' } })
    let answer: (yes: boolean) => void = () => {}
    r.prompts.confirmForce.mockImplementation(async () => await new Promise<boolean>((resolve) => { answer = resolve }))
    await r.updates.offered(available())
    const applying = r.updates.apply(APP, TO)
    await vi.waitFor(() => { expect(r.prompts.confirmForce).toHaveBeenCalledTimes(1) })
    r.updates.withdraw(APP)
    answer(true)
    expect(await applying).toEqual({ ok: false, reason: 'no such offer' })
    expect(r.loader.applyUpdate).not.toHaveBeenCalled()
  })

  it('lets two applies of one offer race without installing twice', async () => {
    const r = rig({ verdict: { status: 'off' }, force: true })
    await r.updates.offered(available())
    const results = await Promise.all([r.updates.apply(APP, TO), r.updates.apply(APP, TO)])
    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(r.loader.applyUpdate).toHaveBeenCalledTimes(1)
  })

  it('lets another task of the origin run while the failure notice is open', async () => {
    const { withOriginQueue } = await import('../origin-queue.js')
    const r = rig({ verified: { yes: true }, applied: { outcome: 'rejected', reason: 'the gateway did not answer' } })
    r.prompts.failed.mockImplementation(async () => await new Promise<void>(() => {}))
    void r.updates.offered(available())
    await vi.waitFor(() => { expect(r.prompts.failed).toHaveBeenCalledTimes(1) })
    expect(await withOriginQueue(APP, async () => 'ran')).toBe('ran')
  })
})

describe('a name that returns to the pinned content', () => {
  it('withdraws the offer, and says so to the key', async () => {
    const r = rig()
    await r.updates.offered(available())
    expect(r.updates.pending(APP)).toBeDefined()
    const before = r.changes.length
    r.updates.withdraw(APP)
    expect(r.updates.pending(APP)).toBeUndefined()
    expect(r.changes.length).toBe(before + 1)
    r.updates.withdraw(APP)
    expect(r.changes.length).toBe(before + 1)
  })
})

describe('apply', () => {
  it('refuses a CID that is not the pending offer', async () => {
    const r = rig({ verdict: { status: 'off' }, force: true })
    await r.updates.offered(available())
    expect(await r.updates.apply(APP, LATER)).toEqual({ ok: false, reason: 'no such offer' })
    expect(await r.updates.apply('https://elsewhere.example', TO)).toEqual({ ok: false, reason: 'no such offer' })
    expect(r.loader.applyUpdate).not.toHaveBeenCalled()
  })

  it('applies a verified offer from the key without a second question', async () => {
    const r = rig({ verified: { yes: false } })
    await r.updates.offered(available())
    expect(await r.updates.apply(APP, TO)).toEqual({ ok: true })
    expect(r.prompts.confirmForce).not.toHaveBeenCalled()
    expect(r.reloaded).toEqual([APP])
  })
})

describe('the cover over the app\'s tabs while an update is taken', () => {
  it('goes up the moment a verified Yes is given, before the new version is fetched, and ends in a reload', async () => {
    let fetched: () => void = () => {}
    const r = rig({ verified: { yes: true }, applying: new Promise<void>((resolve) => { fetched = resolve }) })
    const offering = r.updates.offered(available())
    await vi.waitFor(() => { expect(r.events).toEqual(['cover', 'apply']) })
    expect(r.covered[0]).toMatchObject({ origin: APP, claimedName: 'Test', fromVersion: '1.0.0', toVersion: '1.0.1' })
    fetched()
    await offering
    expect(r.events).toEqual(['cover', 'apply', 'reload'])
  })

  it('goes up after the Trust & Force confirmation and not before it', async () => {
    const r = rig({ verdict: { status: 'off' }, force: true })
    await r.updates.offered(available())
    expect(await r.updates.apply(APP, TO)).toEqual({ ok: true })
    expect(r.events).toEqual(['confirm', 'cover', 'apply', 'reload'])
  })

  it('goes up for an update taken from the key, with no second question', async () => {
    const r = rig({ verified: { yes: false } })
    await r.updates.offered(available())
    await r.updates.apply(APP, TO)
    expect(r.events).toEqual(['cover', 'apply', 'reload'])
  })

  it('never goes up when the person declines Trust & Force', async () => {
    const r = rig({ verdict: { status: 'off' }, force: false })
    await r.updates.offered(available())
    await r.updates.apply(APP, TO)
    expect(r.events).toEqual(['confirm'])
  })

  it('never goes up for a Not now', async () => {
    const r = rig({ verified: { yes: false } })
    await r.updates.offered(available())
    expect(r.events).toEqual([])
  })

  it('is taken away at once when the download fails, before the failure is explained, and nothing reloads', async () => {
    const r = rig({ verified: { yes: true }, applied: { outcome: 'rejected', reason: 'the gateway did not answer' } })
    await r.updates.offered(available())
    expect(r.events).toEqual(['cover', 'apply', 'end', 'failed'])
    expect(r.reloaded).toEqual([])
  })

  it('is taken away when the name moved again, and nothing reloads', async () => {
    const r = rig({ verified: { yes: true }, applied: { outcome: 'rejected', reason: 'moved again', movedAgain: true } })
    await r.updates.offered(available())
    expect(r.events).toEqual(['cover', 'apply', 'end'])
    expect(r.reloaded).toEqual([])
  })

  it('is taken away when the offer moved while Trust & Force was being decided', async () => {
    const r = rig({ verdict: { status: 'off' } })
    let answer: (yes: boolean) => void = () => {}
    r.prompts.confirmForce.mockImplementation(async () => await new Promise<boolean>((resolve) => { answer = resolve }))
    await r.updates.offered(available())
    const applying = r.updates.apply(APP, TO)
    await vi.waitFor(() => { expect(r.prompts.confirmForce).toHaveBeenCalledTimes(1) })
    r.updates.withdraw(APP)
    answer(true)
    await applying
    expect(r.events).toEqual(['cover', 'end'])
  })

  it('is taken away when installing throws', async () => {
    const r = rig({ verified: { yes: false } })
    await r.updates.offered(available())
    r.loader.applyUpdate.mockRejectedValue(new Error('disk full'))
    await expect(r.updates.apply(APP, TO)).rejects.toThrow('disk full')
    expect(r.events).toEqual(['cover', 'end'])
  })
})
