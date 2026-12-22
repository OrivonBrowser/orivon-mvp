// `IntegrationBase.capabilities`: a declaration of any type reads the site manifest's own `Capabilities` through the site's reader, so every kind a
// site can declare reads to the same value, or is refused with the same words. The one rule of the types is that an Account and a Crypto declare no
// network member, and an Account asks for devices and the camera as any principal does, with no microphone or screen.

import { describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES, NETWORK_CAPABILITIES, NETWORK_FREE_TYPES } from '../../../contracts/index.js'
import type { Capabilities, Integration } from '../../../contracts/index.js'
import { readIntegrations } from '../integrations.js'
import { parseManifest } from '../manifest.js'
import { SAMPLES } from './integration-samples.js'

/** Every kind of the site manifest's `Capabilities`, each as a value its reader accepts, written the way a site writes it. */
const KINDS: readonly (readonly [string, Capabilities])[] = [
  ['tcp.connect', { net: { tcp: { connect: ['api.example.com:443'] } } }],
  ['tcp.listen.local', { net: { tcp: { listen: { local: ['8080'] } } } }],
  ['tcp.listen.network', { net: { tcp: { listen: { network: ['6881-6889'] } } } }],
  ['udp.bind.local', { net: { udp: { bind: { local: ['8080'] } } } }],
  ['udp.bind.network', { net: { udp: { bind: { network: ['6881-6889'] } } } }],
  ['udp.send', { net: { udp: { send: ['peer.example.com:6881'] } } }],
  ['https.connect', { net: { https: { connect: ['api.example.com:443', '*:*'] } } }],
  ['concurrentSockets', { net: { concurrentSockets: 8 } }],
  ['fs', { fs: { quotaBytes: 1048576 } }],
  ['id', { id: { curves: ['secp256k1'] } }],
  ['web.context', { web: { contexts: ['https://www.example.com'] } }],
  ['web.embed', { web: { embed: { origins: ['https://a.example'] } } }],
  ['media.camera', { media: { camera: true } }],
  ['media.microphone', { media: { microphone: true } }],
  ['media.screen', { media: { screen: true } }],
  ['secrets', { secrets: {} }],
  ['trust.score', { trust: { score: true } }],
  ['fetch', { fetch: {} }],
  ['devices.hid', { devices: { hid: [{ vendorId: 0x2c97 }] } }],
  ['protocols', { protocols: ['magnet'] }]
]

const manifestWith = (fields: Record<string, unknown>): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, ...fields
})

/** What the site's reader makes of `capabilities` as a manifest's own member, or the reason it refuses. */
function asSite (capabilities: unknown): Capabilities | string {
  const result = parseManifest(manifestWith({ capabilities }))
  return result.ok ? result.manifest.capabilities : result.reason
}

/** What the integrations reader makes of the declaration's `capabilities`, or the reason it refuses the manifest. */
function asIntegration (declaration: Integration, capabilities: unknown): Capabilities | undefined | string {
  const result = parseManifest(manifestWith({ integrations: [{ ...declaration, capabilities }] }))
  return result.ok ? result.manifest.integrations?.[0]?.capabilities : result.reason
}

const networkOf = (capabilities: Capabilities): string | undefined => NETWORK_CAPABILITIES.find((member) => capabilities[member] !== undefined)

/** The types that give a declaration the site's own reading of every kind. */
const FREE_TYPES = INTEGRATION_TYPES.filter((type) => type !== 'library' && !(NETWORK_FREE_TYPES as readonly string[]).includes(type))

describe('integration.capabilities: the site manifest\'s reader, for every type', () => {
  it('lists the two types that may declare no network member, and the members that reach one', () => {
    expect([...NETWORK_FREE_TYPES]).toEqual(['account', 'crypto'])
    expect([...NETWORK_CAPABILITIES]).toEqual(['net', 'fetch', 'web', 'native'])
  })

  it.each(FREE_TYPES.flatMap((type) => KINDS.map(([kind, capabilities]) => [type, kind, capabilities] as const)))(
    'a %s declares %s and reads the value a site reads', (type, _kind, capabilities) => {
      const site = asSite(capabilities)
      expect(typeof site).toBe('object')
      expect(asIntegration(SAMPLES[type], capabilities)).toEqual(site)
    })

  it.each(KINDS)('a Crypto and an Account declare %s: read as a site reads it, or refused when it reaches a network', (_kind, capabilities) => {
    const network = networkOf(capabilities)
    for (const type of ['crypto', 'account'] as const) {
      const read = asIntegration(SAMPLES[type], capabilities)
      if (network !== undefined) {
        expect(read, type).toContain(`integrations[0].capabilities.${network} is refused: a ${type} integration may declare no network member (net, fetch, web, native)`)
      } else if (type === 'crypto' || (capabilities.devices === undefined && capabilities.media === undefined)) {
        expect(read, type).toEqual(asSite(capabilities))
      }
    }
  })

  it('refuses every network member of an Account and a Crypto together with a kind that is allowed, and names the network member', () => {
    for (const type of NETWORK_FREE_TYPES) {
      const read = asIntegration(SAMPLES[type], { secrets: {}, fetch: {} })
      expect(read, type).toContain('integrations[0].capabilities.fetch is refused')
    }
  })

  it('reads the devices and the camera of an Account as a site\'s, refuses its microphone and screen, and reads every member for a Crypto', () => {
    expect(asIntegration(SAMPLES.account, { devices: { hid: [{ vendorId: 1 }] } })).toEqual({ devices: { hid: [{ vendorId: 1 }] } })
    expect(asIntegration(SAMPLES.account, { media: { camera: true } })).toEqual({ media: { camera: true } })
    expect(asIntegration(SAMPLES.account, { media: { microphone: true } })).toContain('integrations[0].capabilities.media is refused: an account integration may ask for the camera, and has no microphone or screen')
    expect(asIntegration(SAMPLES.account, { media: { camera: true, screen: true } })).toContain('has no microphone or screen')
    expect(asIntegration(SAMPLES.crypto, { devices: { hid: [{ vendorId: 1 }] } })).toEqual({ devices: { hid: [{ vendorId: 1 }] } })
    expect(asIntegration(SAMPLES.account, { secrets: {} })).toEqual({ secrets: {} })
  })

  it('no longer reads an Account\'s own `hid` and `camera` members: the entry is skipped and listed', () => {
    const account = { ...SAMPLES.account, camera: true as const }
    const result = parseManifest(manifestWith({ integrations: [account] }))
    expect(result.ok && result.manifest.integrations).toBeFalsy()
    expect(result.ok && result.ignoredIntegrations).toEqual([expect.stringContaining('has an unrecognised field: "camera"')])
  })

  it('reads a declaration with no `capabilities` as it did, with the member absent', () => {
    for (const type of INTEGRATION_TYPES) {
      const { capabilities: _declared, ...declared } = SAMPLES[type] as Record<string, unknown>
      const read = readIntegrations({ integrations: [declared] }).integrations?.[0]
      expect(read, type).toEqual(declared)
      expect(read && 'capabilities' in read, type).toBe(false)
    }
  })

  it('reads `capabilities: {}` as a site\'s empty declaration, kept', () => {
    for (const type of FREE_TYPES) expect(asIntegration(SAMPLES[type], {}), type).toEqual({})
  })

  it('holds a library, which has no grants of its own, to declaring none', () => {
    expect(asIntegration(SAMPLES.library, { fs: {} })).toContain('is a library, which has no grants of its own: it declares none of uses, capabilities and background')
  })
})

describe('integration.capabilities: the refusals a site gets', () => {
  const BAD: readonly (readonly [string, unknown])[] = [
    ['an unknown member', { camera: true }],
    ['a member that is not an object', { net: 'all' }],
    ['a pattern that is not host:port', { net: { tcp: { connect: ['nope'] } } }],
    ['a privileged listen port', { net: { tcp: { listen: { local: ['80'] } } } }],
    ['an empty list', { protocols: [] }],
    ['a sub-glob host', { net: { https: { connect: ['*.example.com:443'] } } }],
    ['a media flag that is false', { media: { camera: false } }],
    ['a field of the Account declared inside it', { hid: [] }],
    ['capabilities that is a list', []]
  ]

  it.each(BAD)('refuses %s, with the site\'s reason under the integration\'s own path', (_label, capabilities) => {
    const site = asSite(capabilities)
    expect(typeof site).toBe('string')
    const read = asIntegration(SAMPLES['network-node'], capabilities)
    expect(typeof read).toBe('string')
    expect(read).toBe((site as string).replace(/^capabilities/, 'integrations[0].capabilities'))
  })

  it('skips an entry a pinned manifest still carries with a refused member, and lists it', () => {
    const pinned = readIntegrations({ integrations: [{ ...SAMPLES.account, capabilities: { net: { https: { connect: ['a.example:443'] } } } }, SAMPLES.crypto] }, true)
    expect(pinned.integrations).toEqual([SAMPLES.crypto])
    expect(pinned.ignored.join('\n')).toContain('integrations[0].capabilities.net is refused')
  })
})

// `net.tcp.router` names the ports its holder may ask the person's router to open and dial from. An integration's host has the door that opens them and a site has none, so a
// site's manifest that declares it is refused where it is read, and an integration's declaration of any type that may reach a network still reads it.
describe('net.tcp.router: an integration\'s declaration alone', () => {
  const ROUTER: Capabilities = { net: { tcp: { router: ['49152-65151'] } } }

  it('is refused in a site\'s manifest, with words that name the member and who may declare it', () => {
    const reason = asSite(ROUTER)
    expect(typeof reason).toBe('string')
    expect(reason).toContain('capabilities.net.tcp.router is refused: only an integration\'s declaration may name router ports')
  })

  it('is refused in a site\'s manifest beside a connect, a listen and a broader net, as it is alone', () => {
    const wide: Capabilities = { net: { concurrentSockets: 4, tcp: { connect: ['api.example.com:443'], listen: { network: ['6881-6889'] }, router: ['6881'] } } }
    expect(asSite(wide)).toContain('capabilities.net.tcp.router is refused')
  })

  it.each(FREE_TYPES)('is read in the declaration of a %s, as written', (type) => {
    expect(asIntegration(SAMPLES[type], ROUTER)).toEqual(ROUTER)
  })

  it('is still a network member: an Account and a Crypto may not declare it', () => {
    for (const type of NETWORK_FREE_TYPES) expect(asIntegration(SAMPLES[type], ROUTER), type).toContain('integrations[0].capabilities.net is refused')
  })

  it('does not reach what a site manifest declares beside its integrations: the site\'s own capabilities are read as a site\'s', () => {
    const result = parseManifest(manifestWith({ capabilities: ROUTER, integrations: [{ ...SAMPLES['network-node'], capabilities: ROUTER }] }))
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.reason).toContain('capabilities.net.tcp.router is refused')
  })
})

// `bare` names a program that runs on the person's computer with their rights. A listed publisher's page or a page on this computer may start one;
// an integration's host is neither, so its declaration is refused where it is read.
describe('bare: a site\'s manifest alone', () => {
  const BARE: Capabilities = { bare: { worker: { pack: 'native/', entries: ['workers/main.js'] } } }

  it('is read in a site\'s manifest, as written', () => {
    expect(asSite(BARE)).toEqual(BARE)
  })

  it.each(INTEGRATION_TYPES)('is refused in the declaration of a %s, with words that name the member', (type) => {
    expect(asIntegration(SAMPLES[type], BARE)).toContain('capabilities.bare is refused: only a site\'s manifest may name a program that runs on the computer')
  })
})
