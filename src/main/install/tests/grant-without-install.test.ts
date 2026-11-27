import { describe, expect, it, vi } from 'vitest'
import type { InstallConsentPrompt } from '../../consent/install-consent.js'
import { grantableWithoutInstall, grantWithoutInstall } from '../grant-without-install.js'
import type { LocalManifestRefusal } from '../grant-without-install.js'
import { MAX_MANIFEST_BYTES } from '../../../loader/manifest/manifest.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import { grantAll } from '../../consent/tests/install-consent.test-helpers.js'

const MANIFEST = {
  orivonApiVersion: 0,
  id: 'dev.example.app',
  name: 'Example',
  version: '1.0.0',
  entry: 'index.html',
  capabilities: { net: { https: { connect: ['api.example.com:443'] } } }
}

function fakeBroker (
  registered = false,
  held: ReadonlyArray<{ capability: string, patterns: readonly string[] }> = [],
  // What `broker.app.manifest` reads back for an ALREADY-registered origin --
  // the widensInvisibleLimits gate reads this for whichever held kind's
  // curves/quota/socket count it compares against. Defaults to MANIFEST
  // itself, matching every test that never varies it.
  previouslyRegisteredManifest: unknown = MANIFEST
): { broker: Broker, registerApp: ReturnType<typeof vi.fn>, grant: ReturnType<typeof vi.fn> } {
  const registerApp = vi.fn(async () => {})
  const grant = vi.fn(async () => ({}))
  const grants = held.map((entry, index) => ({ id: `g${String(index)}`, origin: 'http://127.0.0.1:8874', grantedAt: 0, ...entry }))
  const broker = {
    registerApp,
    grant,
    declinedCapabilitiesFor: async () => undefined,
    recordDeclinedCapabilities: async () => {},
    clearDeclinedConsent: async () => {},
    app: { isRegisteredSync: () => registered, grants: async () => grants, manifest: async () => previouslyRegisteredManifest }
  } as unknown as Broker
  return { broker, registerApp, grant }
}

const okFetch = (text: string) => async () => ({ ok: true, status: 200, text })

describe('grantableWithoutInstall', () => {
  it('accepts a loopback origin in every build, developer mode or not', () => {
    for (const devMode of [false, true]) {
      for (const origin of ['http://127.0.0.1:8874', 'https://127.0.0.1:8874', 'http://127.0.0.2:8874', 'http://[::1]:8874', 'http://localhost:8874', 'http://app.localhost:8874']) {
        expect(grantableWithoutInstall(origin, devMode), `${origin}, developer mode ${String(devMode)}`).toBe(true)
      }
    }
  })

  it('refuses any non-loopback origin, so this never widens the real install path', () => {
    for (const origin of ['https://example.com', 'http://10.0.0.5:80', 'http://192.168.1.9:8874', 'https://169.254.169.254', 'http://0.0.0.0:8874', 'http://localhost.example.com']) {
      expect(grantableWithoutInstall(origin, true)).toBe(false)
    }
  })

  it('refuses a non-http scheme and an unparseable origin', () => {
    expect(grantableWithoutInstall('file:///tmp', true)).toBe(false)
    expect(grantableWithoutInstall('not a url', true)).toBe(false)
  })

  // orivon-ports' fake `.eth` convention -- see this function's own header
  // for why it is accepted despite not being loopback, and why https is
  // refused for it even though loopback allows either scheme.
  it('accepts a plain-http .eth origin only when developer mode is on', () => {
    expect(grantableWithoutInstall('http://freetube.eth', true)).toBe(true)
    expect(grantableWithoutInstall('http://freetube.eth', false)).toBe(false)
  })

  it('refuses https for a .eth origin -- no such name ever presents a real certificate', () => {
    expect(grantableWithoutInstall('https://freetube.eth', true)).toBe(false)
  })

  it('is case-insensitive on a .eth origin, the way URL already lowercases a real host', () => {
    expect(grantableWithoutInstall('http://FreeTube.ETH', true)).toBe(true)
  })

  it('accepts an ENS subname of several labels, in developer mode over http only', () => {
    for (const origin of ['http://thelounge.orivonstack.eth', 'http://a.b.c.eth']) {
      expect(grantableWithoutInstall(origin, true)).toBe(true)
      expect(grantableWithoutInstall(origin, false)).toBe(false)
    }
    expect(grantableWithoutInstall('https://thelounge.orivonstack.eth', true)).toBe(false)
  })

  it('refuses a name that merely ends with the letters "eth" without the dot, and a malformed one', () => {
    for (const origin of [
      'http://acecameth', 'http://.eth', 'http://orivonstack..eth', 'http://-x.orivonstack.eth', 'http://x.-y.eth',
      'http://thelounge.orivonstack.com', 'http://eth'
    ]) {
      expect(grantableWithoutInstall(origin, true)).toBe(false)
    }
  })
})

describe('grantWithoutInstall', () => {
  it('registers the origin and asks for consent, without any bundle', async () => {
    const { broker, registerApp } = fakeBroker()
    const consent = vi.fn(grantAll)
    const result = await grantWithoutInstall(
      { broker, fetchManifest: okFetch(JSON.stringify(MANIFEST)), consent },
      'http://127.0.0.1:8874'
    )
    expect(result).toEqual({ outcome: 'granted-without-install', canonicalOrigin: 'http://127.0.0.1:8874', newlyRegistered: true })
    expect(registerApp).toHaveBeenCalledOnce()
    expect(consent).toHaveBeenCalledOnce()
  })

  it('fetches the manifest from the well-known path, never from a hinted path', async () => {
    const { broker } = fakeBroker()
    const fetchManifest = vi.fn(okFetch(JSON.stringify(MANIFEST)))
    await grantWithoutInstall({ broker, fetchManifest, consent: grantAll }, 'http://127.0.0.1:8874')
    expect(fetchManifest).toHaveBeenCalledWith('http://127.0.0.1:8874/.well-known/orivon.json')
  })

  it('reports newlyRegistered false for an origin already registered, so no reload is forced', async () => {
    const { broker } = fakeBroker(true)
    const result = await grantWithoutInstall(
      { broker, fetchManifest: okFetch(JSON.stringify(MANIFEST)), consent: grantAll },
      'http://127.0.0.1:8874'
    )
    expect(result).toEqual({ outcome: 'granted-without-install', canonicalOrigin: 'http://127.0.0.1:8874', newlyRegistered: false })
  })

  it('rejects without registering when the manifest is missing, malformed or invalid, and says which of the closed set of reasons it was', async () => {
    const cases: Array<[string, () => Promise<{ ok: boolean, status: number, text: string }>, LocalManifestRefusal]> = [
      ['404', async () => ({ ok: false, status: 404, text: '' }), 'http-status'],
      ['not json', okFetch('<!doctype html>'), 'not-json'],
      ['not a manifest', okFetch(JSON.stringify({ hello: 'world' })), 'invalid-manifest'],
      ['over the byte cap', okFetch('x'.repeat(MAX_MANIFEST_BYTES + 1)), 'too-large'],
      // Two UTF-8 bytes per character: under the cap counted in characters, over it in bytes.
      ['over the byte cap in bytes only', okFetch('\u00e9'.repeat(MAX_MANIFEST_BYTES / 2 + 1)), 'too-large']
    ]
    for (const [label, fetchManifest, kind] of cases) {
      const { broker, registerApp } = fakeBroker()
      const result = await grantWithoutInstall({ broker, fetchManifest, consent: grantAll }, 'http://127.0.0.1:8874')
      expect(result, label).toMatchObject({ outcome: 'rejected', kind })
      expect(registerApp, label).not.toHaveBeenCalled()
    }
  })

  // A port's generated asset list takes a real manifest well past 64 KiB.
  it('accepts a manifest over 64 KiB that the loader itself would accept', async () => {
    const assets = Array.from({ length: 2000 }, (_, index) => `static/js/chunk-${String(index).padStart(5, '0')}.bundle.js`)
    const text = JSON.stringify({ ...MANIFEST, assets }, null, 2)
    expect(text.length).toBeGreaterThan(64 * 1024)
    const { broker } = fakeBroker()
    const result = await grantWithoutInstall({ broker, fetchManifest: okFetch(text), consent: grantAll }, 'http://127.0.0.1:8874')
    expect(result.outcome).toBe('granted-without-install')
  })

  it('rejects rather than throwing when the fetch itself fails', async () => {
    const { broker, registerApp } = fakeBroker()
    const result = await grantWithoutInstall(
      { broker, fetchManifest: async () => { throw new Error('ECONNREFUSED') }, consent: grantAll },
      'http://127.0.0.1:8874'
    )
    expect(result).toMatchObject({ outcome: 'rejected', kind: 'fetch-failed' })
    expect(registerApp).not.toHaveBeenCalled()
  })

  it('refuses a re-hint whose manifest WIDENS a held grant, before registering it or prompting -- an all-or-nothing accept would re-grant it under a row labelled already allowed', async () => {
    const { broker, registerApp } = fakeBroker(true, [{ capability: 'https.connect', patterns: ['api.example.com:443'] }])
    const consent = vi.fn(grantAll)
    const widened = { ...MANIFEST, capabilities: { net: { https: { connect: ['*:*'] } }, fs: { quotaBytes: 1024 } } }
    const result = await grantWithoutInstall({ broker, fetchManifest: okFetch(JSON.stringify(widened)), consent }, 'http://127.0.0.1:8874')
    expect(result).toMatchObject({ outcome: 'rejected', kind: 'widens-held-grants' })
    expect(registerApp).not.toHaveBeenCalled()
    expect(consent).not.toHaveBeenCalled()
  })

  it('refuses a re-hint that widens a limit no pattern shows, as the same kind of refusal', async () => {
    const earlier = { ...MANIFEST, capabilities: { fs: { quotaBytes: 1024 } } }
    const { broker, registerApp } = fakeBroker(true, [{ capability: 'fs', patterns: [] }], earlier)
    const consent = vi.fn(grantAll)
    const larger = { ...MANIFEST, capabilities: { fs: { quotaBytes: 1024 * 1024 } } }
    const result = await grantWithoutInstall({ broker, fetchManifest: okFetch(JSON.stringify(larger)), consent }, 'http://127.0.0.1:8874')
    expect(result).toMatchObject({ outcome: 'rejected', kind: 'widens-held-grants' })
    expect(registerApp).not.toHaveBeenCalled()
    expect(consent).not.toHaveBeenCalled()
  })

  it('still prompts when a re-hint only ADDS a capability, leaving held ones as they were', async () => {
    const { broker, registerApp } = fakeBroker(true, [{ capability: 'https.connect', patterns: ['api.example.com:443'] }])
    const consent = vi.fn(grantAll)
    const added = { ...MANIFEST, capabilities: { ...MANIFEST.capabilities, fs: { quotaBytes: 1024 } } }
    const result = await grantWithoutInstall({ broker, fetchManifest: okFetch(JSON.stringify(added)), consent }, 'http://127.0.0.1:8874')
    expect(result).toEqual({ outcome: 'granted-without-install', canonicalOrigin: 'http://127.0.0.1:8874', newlyRegistered: false })
    expect(registerApp).toHaveBeenCalledOnce()
    expect(consent).toHaveBeenCalledOnce()
  })

  describe('the tab is held while its question is open', () => {
    const caller = (events: string[]) => ({
      window: () => undefined,
      stillOn: () => true,
      hold: () => { events.push('hold'); return () => { events.push('release') } }
    })

    it('takes the hold before the origin is registered and keeps it until the question is answered', async () => {
      const events: string[] = []
      const { broker, registerApp } = fakeBroker()
      registerApp.mockImplementation(async () => { events.push('register') })
      const consent = vi.fn<InstallConsentPrompt>(async (_origin, _manifest, capabilities) => { events.push('ask'); return capabilities })

      await grantWithoutInstall({ broker, fetchManifest: okFetch(JSON.stringify(MANIFEST)), consent }, 'http://127.0.0.1:8874', caller(events))

      expect(events).toEqual(['hold', 'register', 'ask', 'release'])
    })

    it('releases the hold when registering the origin fails', async () => {
      const events: string[] = []
      const { broker, registerApp } = fakeBroker()
      registerApp.mockRejectedValueOnce(new Error('no room'))

      await expect(grantWithoutInstall({ broker, fetchManifest: okFetch(JSON.stringify(MANIFEST)), consent: grantAll }, 'http://127.0.0.1:8874', caller(events))).rejects.toThrow('no room')

      expect(events).toEqual(['hold', 'release'])
    })

    it('holds nothing for a manifest that is refused: there is no question to wait for', async () => {
      const events: string[] = []
      const { broker } = fakeBroker()

      await grantWithoutInstall({ broker, fetchManifest: okFetch('<!doctype html>'), consent: grantAll }, 'http://127.0.0.1:8874', caller(events))

      expect(events).toEqual([])
    })
  })
})
