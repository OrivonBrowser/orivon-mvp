import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { APP, baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { decideGrantRequest } from '../../../broker/policy/request-grant.js'
import { patternSetFromCapabilities } from '../../../broker/policy/manifest-patterns.js'
import { buildSiteInfo } from '../../permissions/site-info.js'
import { requestInstallConsent } from '../install-consent.js'
import { requestGrant } from '../request-grant.js'

// `bare.worker` is decided by the origin (`../bare-worker-consent.ts`) and by nothing else: no ordinary door may offer,
// ask about or grant it, whichever origin declares it, and a loopback page's session grant outlives its manifest being read again.

const WORKER = { bare: { worker: { pack: 'worker/', entries: ['main.js'] } } }
const withWorker = (more: object = {}) => manifestWith({ ...WORKER, ...more } as never)
const LOOPBACK = 'http://127.0.0.1:5173'

describe('the ordinary doors', () => {
  it('declare no pattern for the worker, and decide it is not grantable', () => {
    expect(patternSetFromCapabilities(withWorker().capabilities)).toEqual({})
    expect(decideGrantRequest(withWorker(), 'bare.worker', undefined)).toEqual({ allowed: false, patterns: [] })
  })

  it('never ask the first-visit question about a manifest that declares only the worker', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, withWorker())
    const prompt = vi.fn(async () => ['bare.worker' as const])
    expect(await requestInstallConsent(broker, prompt as never, APP, withWorker())).toBe('not-asked')
    expect(prompt).not.toHaveBeenCalled()
    expect(await broker.app.grants(APP)).toEqual([])
  })

  it('ask the first-visit question about the other capabilities only, and grant the worker nothing even when the prompt answers with it', async () => {
    const manifest = withWorker({ fs: { quotaBytes: 1024 } })
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifest)
    const prompt = vi.fn(async (_origin: string, _manifest: unknown, _capabilities: readonly string[]) => ['fs' as const, 'bare.worker' as const])
    await requestInstallConsent(broker, prompt as never, APP, manifest)
    expect(prompt.mock.calls[0]?.[2]).toEqual(['fs'])
    expect((await broker.app.grants(APP)).map((grant) => grant.capability)).toEqual(['fs'])
  })

  it('refuse app.requestGrant for it, and never put a question', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, withWorker())
    const prompt = vi.fn(async () => true)
    expect(await requestGrant(broker, prompt, APP, { capability: 'bare.worker' })).toBe(false)
    expect(prompt).not.toHaveBeenCalled()
    expect(await broker.app.grants(APP)).toEqual([])
  })

  it('offer no row for it in the key popup of an origin that holds no grant', () => {
    const info = buildSiteInfo(APP, withWorker({ fs: { quotaBytes: 1024 } }), [], [], true)
    expect(info.capabilityRows.map((row) => row.capability)).toEqual(['fs'])
    expect(buildSiteInfo(APP, withWorker(), [], [], true).asked).toBe(false)
  })
})

describe('a loopback page\'s session grant', () => {
  it('survives its manifest being registered again, and is not persisted', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(LOOPBACK, withWorker())
    await broker.grant(LOOPBACK, 'bare.worker', [])
    expect(broker.app.heldSync(LOOPBACK, 'bare.worker')).toBe(true)
    await broker.registerApp(LOOPBACK, withWorker())
    expect(broker.app.heldSync(LOOPBACK, 'bare.worker')).toBe(true)
    expect(broker.app.persistedAppsSync().some((app) => app.origin === LOOPBACK)).toBe(false)
  })
})
