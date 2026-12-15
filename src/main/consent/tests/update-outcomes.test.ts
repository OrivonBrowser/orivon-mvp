import { describe, expect, it, vi } from 'vitest'
import { grantAll } from './install-consent.test-helpers.js'
import type { InstallConsentPrompt } from '../install-consent.js'
import { driveLoadResult } from '../update-outcomes.js'
import type { UpdateOutcomeDeps } from '../update-outcomes.js'
import { APP, stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { BrokerCall } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { LoadContext, LoadNeedsCapabilityPrompt, LoadNeedsReconsent, LoadNeedsRollbackChoice, LoadResult } from '../../../loader/index.js'
import type { Grant, Manifest } from '../../../contracts/index.js'
import { fakeBroker, fakeLoader, manifestWith, manifestWithCapabilities } from '../../install/tests/app-install.test-helpers.js'

// S4-5 (docs/planning/step-4-app-loader-plan.md): driveLoadResult drives
// Loader.load()'s three pending outcomes to a real decision. Every "declines"
// or "no prompt wired" case must be provably a no-op -- the previously
// pinned bundle stays exactly as it was, never a half-state -- so most tests
// below assert an ABSENCE of a call (installFetched/reconsider/grant) rather
// than only a return value.

const NO_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }

function fakeTree (): { root: string, assets: [] } {
  return { root: 'sha256:' + 'a'.repeat(64), assets: [] }
}

function reconsentResult (manifest = manifestWith()): LoadNeedsReconsent {
  return { outcome: 'needs-reconsent', canonicalOrigin: APP, manifest, tree: fakeTree(), entries: [], declaration: { bundleHash: fakeTree().root, leaves: [] }, content: { identity: 'cid:bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi', type: 'ipfs', via: 'content', pointersVerified: true } }
}

function capabilityPromptResult (manifest = manifestWithCapabilities(), requestedPatterns: LoadNeedsCapabilityPrompt['requestedPatterns'] = { 'tcp.connect': ['api.example.com:443'] }): LoadNeedsCapabilityPrompt {
  return { outcome: 'needs-capability-prompt', canonicalOrigin: APP, manifest, tree: fakeTree(), entries: [], declaration: undefined, content: undefined, requestedPatterns }
}

function rollbackChoiceResult (manifest = manifestWith('0.7.3'), versionFloor = '1.0.0'): LoadNeedsRollbackChoice {
  return { outcome: 'needs-rollback-choice', canonicalOrigin: APP, manifest, tree: fakeTree(), entries: [], declaration: undefined, content: undefined, versionFloor }
}

describe('driveLoadResult: up-to-date', () => {
  it('withdraws an earlier offer only when the name was read and leads to the pinned content', async () => {
    const withdrawUpdate = vi.fn()
    const deps: UpdateOutcomeDeps = { broker: fakeBroker(), loader: fakeLoader({ outcome: 'rejected', reason: 'unused' }), withdrawUpdate }
    await driveLoadResult(deps, { outcome: 'up-to-date', canonicalOrigin: APP }, NO_GRANTS)
    expect(withdrawUpdate).not.toHaveBeenCalled()
    await driveLoadResult(deps, { outcome: 'up-to-date', canonicalOrigin: APP, atPinnedContent: true }, NO_GRANTS)
    expect(withdrawUpdate).toHaveBeenCalledWith(APP)
  })
})

describe('driveLoadResult: needs-reconsent', () => {
  it('fails closed -- returns the pending result unchanged -- when no reconsentPrompt is wired', async () => {
    const pending = reconsentResult()
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const deps: UpdateOutcomeDeps = { broker: fakeBroker(), loader }

    const result = await driveLoadResult(deps, pending, NO_GRANTS)

    expect(result).toBe(pending)
    expect(loader.installFetched).not.toHaveBeenCalled()
  })

  it('a thrown prompt is treated as declined, and logs rather than propagating', async () => {
    const pending = reconsentResult()
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const reconsentPrompt = vi.fn(async (): Promise<boolean> => { throw new Error('dialog crashed') })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await driveLoadResult({ broker: fakeBroker(), loader, reconsentPrompt }, pending, NO_GRANTS)

    expect(result).toBe(pending)
    expect(loader.installFetched).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('a declined, throwing or unprompted reconsent ends the fetched bundle\'s staging area, and an accepted one does not', async () => {
    const pending = reconsentResult()
    const declined = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    await driveLoadResult({ broker: fakeBroker(), loader: declined, reconsentPrompt: async () => false }, pending, NO_GRANTS)
    expect(declined.discardFetched).toHaveBeenCalledWith(APP, pending.entries)

    const unprompted = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    await driveLoadResult({ broker: fakeBroker(), loader: unprompted }, pending, NO_GRANTS)
    expect(unprompted.discardFetched).toHaveBeenCalledTimes(1)

    const accepted = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => ({ outcome: 'rejected' as const, reason: 'x' })) })
    await driveLoadResult({ broker: fakeBroker(), loader: accepted, reconsentPrompt: async () => true }, pending, NO_GRANTS)
    expect(accepted.discardFetched).not.toHaveBeenCalled()
  })

  // The exit criterion this lane names verbatim: "declining leaves the
  // previously pinned bundle in place and running." Nothing on the LOADER
  // side is ever touched on decline -- there is no separate "undo" path
  // because nothing was ever done.
  it('declining leaves the previously pinned bundle intact -- installFetched is never called, registerApp is never called', async () => {
    const pending = reconsentResult()
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const registerApp = vi.fn(async () => {})
    const reconsentPrompt = vi.fn(async () => false)

    const result = await driveLoadResult({ broker: fakeBroker({ registerApp }), loader, reconsentPrompt }, pending, NO_GRANTS)

    expect(result).toBe(pending)
    expect(loader.installFetched).not.toHaveBeenCalled()
    expect(registerApp).not.toHaveBeenCalled()
  })

  // The security property this lane exists to prove: accepting installs
  // EXACTLY the bytes already fetched, never a second Loader.load() call
  // (which would be a second network fetch, and a second chance for the
  // server to serve something else). `tree`/`entries` are asserted by
  // REFERENCE, not merely deep-equal, to prove they are the very objects
  // the person was shown -- not a re-derived or re-fetched copy.
  it('accepting installs the bytes already fetched -- installFetched receives the exact tree/entries, and load() is never called', async () => {
    const pending = reconsentResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const reconsentPrompt = vi.fn(async () => true)

    const result = await driveLoadResult({ broker: fakeBroker(), loader, reconsentPrompt }, pending, NO_GRANTS)

    expect(loader.installFetched).toHaveBeenCalledExactlyOnceWith(pending.canonicalOrigin, pending.manifest, pending.tree, pending.entries, pending.declaration, pending.content)
    expect(loader.load).not.toHaveBeenCalled()
    expect(result).toBe(installed)
  })

  it('a rejected installFetched (a storage failure) is returned as-is, and never runs registerApp/consent', async () => {
    const pending = reconsentResult()
    const rejected: LoadResult = { outcome: 'rejected', reason: 'disk full' }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => rejected) })
    const registerApp = vi.fn(async () => {})
    const reconsentPrompt = vi.fn(async () => true)

    const result = await driveLoadResult({ broker: fakeBroker({ registerApp }), loader, reconsentPrompt }, pending, NO_GRANTS)

    expect(result).toBe(rejected)
    expect(registerApp).not.toHaveBeenCalled()
  })

  it('registerApp runs, and consent is offered, once an accepted reconsent actually installs', async () => {
    const pending = reconsentResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const registerApp = vi.fn(async () => {})
    const consent = vi.fn(grantAll)
    const reconsentPrompt = vi.fn(async () => true)

    await driveLoadResult({ broker: fakeBroker({ registerApp }), loader, consent, reconsentPrompt }, pending, NO_GRANTS)

    expect(registerApp).toHaveBeenCalledExactlyOnceWith(APP, pending.manifest)
    // manifestWith()'s default manifest declares no capabilities, so
    // requestInstallConsent's own dedup (install-consent.ts) never reaches
    // the prompt -- this only proves registerApp ran BEFORE it, matching
    // finishInstall's own ordering.
    expect(consent).not.toHaveBeenCalled()
  })

  // Task 1: a caller that has left by the time the prompt resolves is
  // treated like a decline -- nothing installs -- however the prompt itself
  // answered.
  it('a caller that has left by the time reconsentPrompt resolves never installs, even though it resolved true', async () => {
    const pending = reconsentResult()
    const neverReached: LoadResult = { outcome: 'rejected', reason: 'should never be reached' }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => neverReached) })
    const reconsentPrompt = vi.fn(async () => true)
    const caller = { window: () => undefined, stillOn: () => false }

    const result = await driveLoadResult({ broker: fakeBroker(), loader, reconsentPrompt }, pending, NO_GRANTS, caller)

    expect(result).toBe(pending)
    expect(loader.installFetched).not.toHaveBeenCalled()
  })
})

describe('driveLoadResult: needs-capability-prompt', () => {
  it('fails closed when no capabilityPrompt is wired', async () => {
    const pending = capabilityPromptResult()
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })

    const result = await driveLoadResult({ broker: fakeBroker(), loader }, pending, NO_GRANTS)

    expect(result).toBe(pending)
    expect(loader.installFetched).not.toHaveBeenCalled()
  })

  it('declining leaves the previously pinned bundle intact -- no install, no grant', async () => {
    const calls: BrokerCall[] = []
    const pending = capabilityPromptResult()
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const capabilityPrompt = vi.fn(async () => false)

    const result = await driveLoadResult({ broker: fakeBroker({}, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(result).toBe(pending)
    expect(loader.installFetched).not.toHaveBeenCalled()
    expect(calls.some((call) => call.method === 'grant')).toBe(false)
  })

  it('the prompt is called with the widened patterns the update actually asks for', async () => {
    const requestedPatterns = { 'tcp.connect': ['*:*'] as const }
    const pending = capabilityPromptResult(manifestWithCapabilities(), requestedPatterns)
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const capabilityPrompt = vi.fn(async () => false)

    await driveLoadResult({ broker: fakeBroker(), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(capabilityPrompt).toHaveBeenCalledExactlyOnceWith(APP, pending.manifest, requestedPatterns, undefined, [])
  })

  it('accepting installs the bytes already fetched, with no second loader.load() call', async () => {
    const pending = capabilityPromptResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)

    const result = await driveLoadResult({ broker: fakeBroker(), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(loader.installFetched).toHaveBeenCalledExactlyOnceWith(pending.canonicalOrigin, pending.manifest, pending.tree, pending.entries, pending.declaration, pending.content)
    expect(loader.load).not.toHaveBeenCalled()
    expect(result.outcome).toBe('installed')
  })

  it('grants exactly the capability the manifest declares, once accepted', async () => {
    const calls: BrokerCall[] = []
    const pending = capabilityPromptResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)

    await driveLoadResult({ broker: fakeBroker({}, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(calls).toContainEqual({ method: 'grant', origin: APP, args: { capability: 'tcp.connect', patterns: ['api.example.com:443'] } })
  })

  // A172(3): accepting retires the refusal of a kind the question named -- each was shown and accepted -- and of no other
  // kind: a refusal of something the question did not ask about is not undone by one unrelated widening.
  it('A172(3): accepting retires the refusal of a kind it asked about', async () => {
    const calls: BrokerCall[] = []
    const pending = capabilityPromptResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)

    await driveLoadResult({ broker: fakeBroker({ declinedCapabilities: ['tcp.connect'] }, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(calls).toContainEqual({ method: 'clearDeclinedConsent', origin: APP, args: undefined })
  })

  it('a capability the person refused stays refused through an accepted update: only the refusals of the kinds asked are retired', async () => {
    const calls: BrokerCall[] = []
    const pending = capabilityPromptResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)

    await driveLoadResult({ broker: fakeBroker({ declinedCapabilities: ['secrets', 'tcp.connect'] }, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(calls.some((call) => call.method === 'clearDeclinedConsent')).toBe(false)
    expect(calls).toContainEqual({ method: 'recordDeclinedConsent', origin: APP, args: expect.anything() })
    const recorded = calls.find((call) => call.method === 'recordDeclinedConsent')
    expect(JSON.stringify(recorded?.args)).toContain('secrets')
    expect(JSON.stringify(recorded?.args)).not.toContain('tcp.connect')
    expect(calls.filter((call) => call.method === 'grant').map((call) => (call.args as { capability: string }).capability)).toEqual(['tcp.connect'])
  })

  it('a refusal nobody asked about is not touched when the update only widens something else', async () => {
    const calls: BrokerCall[] = []
    const pending = capabilityPromptResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })

    await driveLoadResult({ broker: fakeBroker({ declinedCapabilities: ['secrets'] }, calls), loader, capabilityPrompt: vi.fn(async () => true) }, pending, NO_GRANTS)

    expect(calls.some((call) => call.method === 'clearDeclinedConsent' || call.method === 'recordDeclinedConsent')).toBe(false)
  })

  describe('the rows the person already allows are named to the question', () => {
    const HELD: Grant = { id: 'g0', origin: APP, capability: 'tcp.connect', patterns: ['api.example.com:443'], grantedAt: 0 }
    const manifestWithFs = (quotaBytes: number): Manifest => ({ orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: { net: { tcp: { connect: ['api.example.com:443'] } }, fs: { quotaBytes } } })
    const asked = { 'tcp.connect': ['api.example.com:443'], fs: [] } as const

    async function heldSeenBy (previous: Manifest | undefined, next: Manifest): Promise<unknown> {
      const capabilityPrompt = vi.fn(async (..._args: unknown[]) => false)
      const broker = stubBroker([], {
        grants: async () => [HELD],
        manifest: async () => { if (previous === undefined) throw new Error('no manifest'); return previous }
      })
      await driveLoadResult({ broker, loader: fakeLoader({ outcome: 'rejected', reason: 'unused' }), capabilityPrompt }, capabilityPromptResult(next, asked), NO_GRANTS)
      return capabilityPrompt.mock.calls[0]?.[4]
    }

    it('names a kind held in full, so the new row stands out', async () => {
      expect(await heldSeenBy(manifestWithFs(1024), manifestWithFs(1024))).toEqual(['tcp.connect'])
    })

    it('names none when a limit the patterns cannot show grew, since a row would then read as unchanged', async () => {
      expect(await heldSeenBy(manifestWithFs(1024), manifestWithFs(4096))).toEqual([])
    })

    it('names none when the manifest in force cannot be read', async () => {
      expect(await heldSeenBy(undefined, manifestWithFs(1024))).toEqual([])
    })

    it('does not call a widened kind held', async () => {
      const capabilityPrompt = vi.fn(async (..._args: unknown[]) => false)
      const broker = stubBroker([], { grants: async () => [HELD], manifest: async () => manifestWithFs(1024) })
      const wide: Manifest = { ...manifestWithFs(1024), capabilities: { net: { tcp: { connect: ['*:*'] } } } }
      await driveLoadResult({ broker, loader: fakeLoader({ outcome: 'rejected', reason: 'unused' }), capabilityPrompt }, capabilityPromptResult(wide, { 'tcp.connect': ['*:*'] }), NO_GRANTS)
      expect(capabilityPrompt.mock.calls[0]?.[4]).toEqual([])
    })
  })

  // capability-api.md design rule 4: a grant can never exceed the manifest.
  // Even if a caller handed driveLoadResult a `requestedPatterns` claiming
  // MORE than the manifest itself declares -- the shape a bug upstream, or
  // a hostile Loader implementation, could produce -- decideGrantRequest
  // still bounds what actually reaches broker.grant to the manifest's own
  // patterns, and never grants a capability the manifest never declared at
  // all.
  it('never grants beyond what the manifest itself declares, even if requestedPatterns claims more', async () => {
    const calls: BrokerCall[] = []
    const manifest = manifestWithCapabilities() // declares only tcp.connect -> ['api.example.com:443']
    const overclaiming = {
      'tcp.connect': ['*:*'], // wider than the manifest's own narrow pattern
      fs: [] // a capability this manifest never declared at all
    } as const
    const pending = capabilityPromptResult(manifest, overclaiming)
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)

    await driveLoadResult({ broker: fakeBroker({}, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    const grantCalls = calls.filter((call) => call.method === 'grant')
    // tcp.connect is granted, but bounded to the MANIFEST's own pattern --
    // never the wider '*:*' the (hypothetically corrupted) requestedPatterns claimed.
    expect(grantCalls).toContainEqual({ method: 'grant', origin: APP, args: { capability: 'tcp.connect', patterns: ['api.example.com:443'] } })
    // fs was never declared by the manifest at all, so decideGrantRequest
    // refuses it outright -- no grant call for it, however requestedPatterns
    // was built.
    expect(grantCalls.some((call) => (call.args as { capability: string }).capability === 'fs')).toBe(false)
  })

  // Finding 2 (A156, docs/open-questions.md): grantDeclared used to call
  // broker.grant() for EVERY capability in requestedPatterns unconditionally
  // -- the manifest's whole declared set, not the delta. broker.grant()
  // mints a fresh GrantId and tears down every live handle under whatever
  // grant it replaces (broker/index.ts's own grant()), so re-granting a
  // capability whose authority did not actually change kills a real,
  // unrelated, in-progress connection for no reason the person could see:
  // they accepted a dialog about fs, and their open tcp.connect socket died.
  it('does not re-grant a capability the origin already holds unchanged, but still grants a genuinely new one', async () => {
    const calls: BrokerCall[] = []
    const manifest: Manifest = {
      orivonApiVersion: 0,
      id: 'app.test',
      name: 'Test',
      version: '1.0.0',
      entry: 'index.html',
      capabilities: { net: { tcp: { connect: ['api.example.com:443'] } }, fs: { quotaBytes: 1024 } }
    }
    const requestedPatterns = { 'tcp.connect': ['api.example.com:443'], fs: [] } as const
    const pending = capabilityPromptResult(manifest, requestedPatterns)
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)
    // Already held, with EXACTLY the manifest's own declared pattern -- an
    // existing, live grant this update never touches.
    const existingGrant: Grant = { id: 'g0', origin: APP, capability: 'tcp.connect', patterns: ['api.example.com:443'], grantedAt: 0 }

    await driveLoadResult({ broker: fakeBroker({ grants: [existingGrant] }, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    const grantCalls = calls.filter((call) => call.method === 'grant')
    expect(grantCalls.some((call) => (call.args as { capability: string }).capability === 'tcp.connect')).toBe(false)
    // fs is a genuinely new capability and must still be granted.
    expect(grantCalls).toContainEqual({ method: 'grant', origin: APP, args: { capability: 'fs', patterns: [] } })
  })

  it('treats the same patterns in a different order as unchanged -- no re-grant', async () => {
    const calls: BrokerCall[] = []
    const manifest: Manifest = {
      orivonApiVersion: 0,
      id: 'app.test',
      name: 'Test',
      version: '1.0.0',
      entry: 'index.html',
      capabilities: { net: { tcp: { connect: ['a.example.com:443', 'b.example.com:443'] } } }
    }
    const requestedPatterns = { 'tcp.connect': ['a.example.com:443', 'b.example.com:443'] } as const
    const pending = capabilityPromptResult(manifest, requestedPatterns)
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)
    // Same two patterns, reverse order -- must still read as "unchanged", not
    // as a widening that happens to net out to the same set.
    const existingGrant: Grant = { id: 'g0', origin: APP, capability: 'tcp.connect', patterns: ['b.example.com:443', 'a.example.com:443'], grantedAt: 0 }

    await driveLoadResult({ broker: fakeBroker({ grants: [existingGrant] }, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(calls.some((call) => call.method === 'grant')).toBe(false)
  })

  it('still re-grants a capability whose pattern set actually narrowed', async () => {
    const calls: BrokerCall[] = []
    const manifest: Manifest = {
      orivonApiVersion: 0,
      id: 'app.test',
      name: 'Test',
      version: '1.0.0',
      entry: 'index.html',
      capabilities: { net: { tcp: { connect: ['a.example.com:443'] } } }
    }
    const requestedPatterns = { 'tcp.connect': ['a.example.com:443'] } as const
    const pending = capabilityPromptResult(manifest, requestedPatterns)
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { installFetched: vi.fn(async () => installed) })
    const capabilityPrompt = vi.fn(async () => true)
    // The origin previously held BOTH hosts; the manifest now declares only
    // one -- a genuine authority change, which must still re-grant (and
    // therefore still tear down whatever the wider grant authorised).
    const existingGrant: Grant = { id: 'g0', origin: APP, capability: 'tcp.connect', patterns: ['a.example.com:443', 'b.example.com:443'], grantedAt: 0 }

    await driveLoadResult({ broker: fakeBroker({ grants: [existingGrant] }, calls), loader, capabilityPrompt }, pending, NO_GRANTS)

    expect(calls).toContainEqual({ method: 'grant', origin: APP, args: { capability: 'tcp.connect', patterns: ['a.example.com:443'] } })
  })
})

describe('driveLoadResult: needs-rollback-choice', () => {
  it('fails closed when no rollbackChoicePrompt is wired', async () => {
    const pending = rollbackChoiceResult()
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const acknowledgeRollback = vi.fn(async () => {})

    const result = await driveLoadResult({ broker: fakeBroker({ acknowledgeRollback }), loader }, pending, NO_GRANTS)

    expect(result).toBe(pending)
    expect(acknowledgeRollback).not.toHaveBeenCalled()
    expect(loader.reconsider).not.toHaveBeenCalled()
  })

  it('declining leaves the previously pinned bundle intact -- no acknowledgement, no reconsider', async () => {
    const pending = rollbackChoiceResult()
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const acknowledgeRollback = vi.fn(async () => {})
    const rollbackChoicePrompt = vi.fn(async () => false)

    const result = await driveLoadResult({ broker: fakeBroker({ acknowledgeRollback }), loader, rollbackChoicePrompt }, pending, NO_GRANTS)

    expect(result).toBe(pending)
    expect(acknowledgeRollback).not.toHaveBeenCalled()
    expect(loader.reconsider).not.toHaveBeenCalled()
  })

  it('the prompt receives the origin\'s own version floor, not just the offered version', async () => {
    const pending = rollbackChoiceResult(manifestWith('0.7.3'), '1.4.0')
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' })
    const rollbackChoicePrompt = vi.fn(async () => false)

    await driveLoadResult({ broker: fakeBroker(), loader, rollbackChoicePrompt }, pending, NO_GRANTS)

    expect(rollbackChoicePrompt).toHaveBeenCalledExactlyOnceWith(APP, pending.manifest, '1.4.0')
  })

  // A68 (docs/open-questions.md): the acknowledgement is the SPECIFIC
  // version just offered, never a per-origin flag -- so a LATER, different
  // below-floor version is not silently waved through by this one.
  it('acknowledges exactly the offered version, and re-runs the decision with NO second fetch', async () => {
    const pending = rollbackChoiceResult(manifestWith('0.7.3'), '1.4.0')
    const context: LoadContext = { grantedPatterns: { 'tcp.connect': ['api.example.com:443'] }, versionFloor: '1.4.0', acknowledgedRollbackVersion: undefined }
    const acknowledgeRollback = vi.fn(async () => {})
    const reconsidered: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: '0.7.3', pinnedAt: 0 }, rollbackNotice: true }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { reconsider: vi.fn(async () => reconsidered) })
    const rollbackChoicePrompt = vi.fn(async () => true)

    const result = await driveLoadResult({ broker: fakeBroker({ acknowledgeRollback }), loader, rollbackChoicePrompt }, pending, context)

    expect(acknowledgeRollback).toHaveBeenCalledExactlyOnceWith(APP, '0.7.3')
    // reconsider() is handed the SAME tree/entries the person was shown --
    // never load(), which would be a second network fetch.
    expect(loader.reconsider).toHaveBeenCalledExactlyOnceWith(pending.canonicalOrigin, pending.manifest, pending.tree, pending.entries, pending.declaration, pending.content, {
      ...context,
      acknowledgedRollbackVersion: '0.7.3'
    })
    expect(loader.load).not.toHaveBeenCalled()
    expect(result).toBe(reconsidered)
  })

  it('a version rejected by acknowledgeRollback\'s own write still proceeds to reconsider for this session', async () => {
    const pending = rollbackChoiceResult()
    const reconsidered: LoadResult = { outcome: 'rejected', reason: 'unused after acknowledge' }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { reconsider: vi.fn(async () => reconsidered) })
    const acknowledgeRollback = vi.fn(async () => { throw new Error('EACCES') })
    const rollbackChoicePrompt = vi.fn(async () => true)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await driveLoadResult({ broker: fakeBroker({ acknowledgeRollback }), loader, rollbackChoicePrompt }, pending, NO_GRANTS)

    expect(loader.reconsider).toHaveBeenCalledOnce()
    expect(result).toBe(reconsidered)
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })

  // ADR-0013's 2026-09-05 amendment: an acknowledged rollback is never LESS
  // scrutinised than an ordinary update carrying the same change -- if
  // reconsider() itself comes back with a widened-capability prompt, that
  // must still be driven through the SAME capability-prompt handling, not
  // silently installed.
  it('a reconsidered result that still needs a capability prompt is driven through the same handling, recursively', async () => {
    const pending = rollbackChoiceResult()
    const widened = capabilityPromptResult()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: widened.manifest, pin: { schema: 1, origin: APP, bundleHash: widened.tree.root, assets: [], version: widened.manifest.version, pinnedAt: 0 } }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, {
      reconsider: vi.fn(async () => widened),
      installFetched: vi.fn(async () => installed)
    })
    const rollbackChoicePrompt = vi.fn(async () => true)
    const capabilityPrompt = vi.fn(async () => true)
    const calls: BrokerCall[] = []

    const result = await driveLoadResult({ broker: fakeBroker({ acknowledgeRollback: async () => {} }, calls), loader, rollbackChoicePrompt, capabilityPrompt }, pending, NO_GRANTS)

    expect(capabilityPrompt).toHaveBeenCalledExactlyOnceWith(APP, widened.manifest, widened.requestedPatterns, undefined, [])
    expect(loader.installFetched).toHaveBeenCalledExactlyOnceWith(widened.canonicalOrigin, widened.manifest, widened.tree, widened.entries, widened.declaration, widened.content)
    expect(calls).toContainEqual({ method: 'grant', origin: APP, args: { capability: 'tcp.connect', patterns: ['api.example.com:443'] } })
    expect(result).toBe(installed)
  })

  it('a reconsidered result with no further prompt needed (rollback-notice) still runs registerApp', async () => {
    const pending = rollbackChoiceResult()
    const registerApp = vi.fn(async () => {})
    const reconsidered: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest: pending.manifest, pin: { schema: 1, origin: APP, bundleHash: pending.tree.root, assets: [], version: pending.manifest.version, pinnedAt: 0 }, rollbackNotice: true }
    const loader = fakeLoader({ outcome: 'rejected', reason: 'unused' }, { reconsider: vi.fn(async () => reconsidered) })
    const rollbackChoicePrompt = vi.fn(async () => true)

    const result = await driveLoadResult({ broker: fakeBroker({ acknowledgeRollback: async () => {}, registerApp }), loader, rollbackChoicePrompt }, pending, NO_GRANTS)

    expect(registerApp).toHaveBeenCalledExactlyOnceWith(APP, pending.manifest)
    expect(result).toBe(reconsidered)
  })
})

describe('driveLoadResult: passthrough outcomes', () => {
  it('installed: registers the app and offers consent', async () => {
    const manifest = manifestWith()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest, pin: { schema: 1, origin: APP, bundleHash: 'sha256:' + 'a'.repeat(64), assets: [], version: manifest.version, pinnedAt: 0 } }
    const registerApp = vi.fn(async () => {})

    const result = await driveLoadResult({ broker: fakeBroker({ registerApp }), loader: fakeLoader({ outcome: 'rejected', reason: 'unused' }) }, installed, NO_GRANTS)

    expect(registerApp).toHaveBeenCalledExactlyOnceWith(APP, manifest)
    expect(result).toBe(installed)
  })

  it('rejected: returned unchanged, never touches the broker', async () => {
    const rejected: LoadResult = { outcome: 'rejected', reason: 'malformed manifest' }
    const registerApp = vi.fn(async () => {})

    const result = await driveLoadResult({ broker: fakeBroker({ registerApp }), loader: fakeLoader({ outcome: 'rejected', reason: 'unused' }) }, rejected, NO_GRANTS)

    expect(result).toBe(rejected)
    expect(registerApp).not.toHaveBeenCalled()
  })
})

describe('driveLoadResult: the tab is held from registering the origin until the question is answered', () => {
  const caller = (events: string[]) => ({
    window: () => undefined,
    stillOn: () => true,
    hold: () => { events.push('hold'); return () => { events.push('release') } }
  })

  it('an installed app holds before registerApp and releases after the consent question', async () => {
    const events: string[] = []
    const manifest = manifestWithCapabilities()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest, pin: { schema: 1, origin: APP, bundleHash: 'sha256:' + 'a'.repeat(64), assets: [], version: manifest.version, pinnedAt: 0 } }
    const registerApp = vi.fn(async () => { events.push('register') })
    const consent = vi.fn<InstallConsentPrompt>(async (_origin, _manifest, capabilities) => { events.push('ask'); return capabilities })

    await driveLoadResult({ broker: fakeBroker({ registerApp }), loader: fakeLoader({ outcome: 'rejected', reason: 'unused' }), consent }, installed, NO_GRANTS, caller(events))

    expect(events).toEqual(['hold', 'register', 'ask', 'release'])
  })

  it('releases the hold when registering the origin fails', async () => {
    const events: string[] = []
    const manifest = manifestWithCapabilities()
    const installed: LoadResult = { outcome: 'installed', canonicalOrigin: APP, manifest, pin: { schema: 1, origin: APP, bundleHash: 'sha256:' + 'a'.repeat(64), assets: [], version: manifest.version, pinnedAt: 0 } }
    const consent = vi.fn(grantAll)
    const broker = fakeBroker({ registerApp: async () => { throw new Error('floor not persisted') } })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await driveLoadResult({ broker, loader: fakeLoader({ outcome: 'rejected', reason: 'unused' }), consent }, installed, NO_GRANTS, caller(events))

    expect(events).toEqual(['hold', 'release'])
    consoleError.mockRestore()
  })
})
