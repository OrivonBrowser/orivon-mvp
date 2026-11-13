// What a session that follows the computer holds back, in every window the review of the composed script listed: a name on the integration
// path that the launch does not map is held unless the script the session was last set to sends it to the name front.

import { describe, expect, it } from 'vitest'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { NameRouter } from '../../../protocols/name-router.js'
import type { NameGroup, NameRow } from '../../../protocols/name-router.js'
import { createNameFence } from '../name-fence.js'
import { trackProxySet } from '../proxy-answers.js'
import { createNameComposer } from '../proxy-mirror/name-script.js'
import { createNameFeed } from '../proxy-mirror/name-feed.js'
import { DIRECT_BASE } from '../proxy-mirror/tests/name-script.test-helpers.js'
import type { SystemProxyConfig } from '../system-follow.js'

const integration = (id: string): NameRow => ({ kind: 'integration', id, state: 'on' })
const ENGINE: NameRow = { kind: 'engine', id: 'chromium', state: 'on' }
const group = (key: string, rows: readonly NameRow[]): NameGroup => ({ key, rows })

/** The hosts of each kind: a name the launch maps, one claimed since launch, and one no group names (every other name, when `*` is above the engine). */
const MAPPED = 'vitalik.eth'
const LAUNCH_MAPPED = 'site.mapped'
const PENDING = 'site.pending'
const OTHER = 'shop.anything'
const DEVELOPER = 'clipboardprobe.eth'

interface World {
  readonly fence: (target: object, host: string) => ReturnType<ReturnType<typeof createNameFence>>
  /** A session last set to the composed script of the routing the router has now. */
  readonly composedSession: () => Promise<object>
  readonly router: NameRouter
  readonly session: (config: SystemProxyConfig | undefined) => Promise<object>
  readonly compose: () => SystemProxyConfig
  readonly tunnelled: Set<object>
  /** The configs the mirror says point a session at the bridge. */
  readonly bridges: WeakSet<object>
  /** Whether the computer's proxy asked the bridge for a sign-in. */
  readonly signIn: { on: boolean }
}

function world (otherOnFront = true, developerHosts: readonly string[] = []): World {
  const router = new NameRouter()
  const table = new ProtocolAddresses(BUILTIN_PROTOCOLS)
  table.mapNamespaces(installedNamesDescriptor(['.mapped']))
  table.claimNamespaces(installedNamesDescriptor(['.mapped', '.pending']))
  const rows = [group('eth', [integration('ens')]), group('mapped', [integration('m')]), group('pending', [integration('p')])]
  router.setGroups(otherOnFront ? [...rows, group('*', [integration('any'), ENGINE])] : rows)
  const composer = createNameComposer()
  const routing = createNameFeed({ router, frontPort: () => 4321, launchSuffixes: () => table.routedSuffixes(), developerHosts: () => developerHosts })
  const tunnelled = new Set<object>()
  const bridges = new WeakSet<object>()
  const signIn = { on: false }
  const compose = (): SystemProxyConfig => {
    const config = composer.compose(DIRECT_BASE, routing() ?? (() => { throw new Error('no front') })())
    if (config === undefined) throw new Error('not composed')
    return config
  }
  const session = async (config: SystemProxyConfig | undefined): Promise<object> => {
    const made = {}
    if (config !== undefined) await trackProxySet(made, async () => {}, undefined, config)
    return made
  }
  return {
    fence: createNameFence({ pathOf: (host) => router.pathOf(host), table, tunnelOf: (target) => tunnelled.has(target) ? 'socks5' : undefined, routingOf: composer.routingOf, isBridge: (config) => bridges.has(config), signedIn: () => signIn.on }),
    composedSession: async () => await session(compose()),
    router, session, compose, tunnelled, bridges, signIn
  }
}

describe('what a session that follows the computer holds back', () => {
  describe('a session on the script that sends the names to the front', () => {
    it('carries a name no group names, and holds a name under a namespace claimed since launch whatever script the session runs', async () => {
      const w = world()
      const target = await w.composedSession()
      expect(w.fence(target, OTHER)).toBeUndefined()
      expect(w.fence(target, PENDING)).toEqual({ kind: 'pending', namespace: '.pending' })
    })

    it.each([MAPPED, LAUNCH_MAPPED, 'x.orivon', 'localhost', '10.0.0.1', '[::1]', 'a.0x7f', 'intranet'])('leaves %s to the verifier-name guard or to the computer: never held here', async (host) => {
      const w = world()
      expect(w.fence(await w.composedSession(), host)).toBeUndefined()
      expect(w.fence(await w.session({ mode: 'system' }), host)).toBeUndefined()
    })

    it('leaves a developer host, which the script answers DIRECT for the launch rules to carry, and its root-dot spelling, which the front refuses, to the verifier-name guard', async () => {
      const w = world(true, [DEVELOPER])
      const target = await w.composedSession()
      expect(w.fence(target, DEVELOPER)).toBeUndefined()
      expect(w.fence(target, `${DEVELOPER}.`)).toBeUndefined()
    })
  })

  describe('startup, before the first pass has applied a script', () => {
    it('holds every name on the integration path the launch does not map in a session still on the system\'s config, and leaves the launch names alone', async () => {
      const w = world()
      for (const config of [{ mode: 'system' } as SystemProxyConfig, { mode: 'direct' } as SystemProxyConfig]) {
        const target = await w.session(config)
        expect(w.fence(target, OTHER), 'every other name').toEqual({ kind: 'uncarried' })
        expect(w.fence(target, PENDING), 'a claimed one').toEqual({ kind: 'pending', namespace: '.pending' })
        expect(w.fence(target, MAPPED), 'a launch name').toBeUndefined()
      }
    })

    it('holds them in a session nothing has set yet', async () => {
      const w = world()
      const target = await w.session(undefined)
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
      expect(w.fence(target, PENDING)).toEqual({ kind: 'pending', namespace: '.pending' })
    })
  })

  describe('a plain copy of the computer\'s rules, its script wrapped, or a script that is not the composer\'s', () => {
    it.each([
      ['a copy of the manual rules', { mode: 'fixed_servers', proxyRules: 'corporate.test:3128', proxyBypassRules: '*.eth' } as SystemProxyConfig],
      ['the computer\'s script, wrapped', { mode: 'pac_script', pacScript: 'data:application/x-ns-proxy-autoconfig;base64,AAAA' } as SystemProxyConfig],
      ['the dead end', { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1', proxyBypassRules: '<-loopback>' } as SystemProxyConfig]
    ])('holds in a session set to %s', async (_, config) => {
      const w = world()
      const target = await w.session(config)
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
      expect(w.fence(target, PENDING)).toEqual({ kind: 'pending', namespace: '.pending' })
    })

    it('holds in a session set to a copy of the composed config, since only the config the composer made says what it was made for', async () => {
      const w = world()
      const target = await w.session({ ...w.compose() })
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
    })
  })

  describe('a session on the bridge', () => {
    const BRIDGE = (): SystemProxyConfig => ({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:41000', proxyBypassRules: '<-loopback>' })

    it('carries a name on the integration path, which the bridge hands to the name chain, and still holds a name under a namespace claimed since launch', async () => {
      const w = world()
      const config = BRIDGE()
      w.bridges.add(config)
      const target = await w.session(config)
      expect(w.fence(target, OTHER)).toBeUndefined()
      expect(w.fence(target, MAPPED)).toBeUndefined()
      expect(w.fence(target, PENDING)).toEqual({ kind: 'pending', namespace: '.pending' })
    })

    it('carries them in a session set to a bridge config of an earlier port, which fails when nothing listens there and sends nothing to the computer', async () => {
      const w = world()
      const earlier = BRIDGE()
      w.bridges.add(earlier)
      const target = await w.session(earlier)
      w.bridges.add({ ...earlier, proxyRules: 'http://127.0.0.1:41001' })
      expect(w.fence(target, OTHER)).toBeUndefined()
    })

    it('holds in a session set to a config that only looks like the bridge\'s, since only the mirror says which config is one', async () => {
      const w = world()
      const target = await w.session(BRIDGE())
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
    })

    it('holds a name while the session is being set, and carries it once the set ended on the bridge', async () => {
      const w = world()
      const config = BRIDGE()
      w.bridges.add(config)
      const target = await w.session({ mode: 'system' })
      let release: () => void = () => {}
      const under = trackProxySet(target, async () => await new Promise<void>((resolve) => { release = resolve }), undefined, config)
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
      release()
      await under
      expect(w.fence(target, OTHER)).toBeUndefined()
    })
  })

  describe('a proxy that asked the bridge for a sign-in', () => {
    it('holds a name on the integration path in a session on the system\'s config, and says it is for the sign-in', async () => {
      const w = world()
      w.signIn.on = true
      const target = await w.session({ mode: 'system' })
      expect(w.fence(target, OTHER)).toEqual({ kind: 'sign-in' })
      expect(w.fence(target, PENDING), 'a claimed namespace is still the restart').toEqual({ kind: 'pending', namespace: '.pending' })
      expect(w.fence(target, MAPPED), 'a launch name is the verifier-name guard\'s').toBeUndefined()
    })

    it('holds one in a session whose set is under way, and leaves a session on a composed script alone', async () => {
      const w = world()
      w.signIn.on = true
      expect(w.fence(await w.composedSession(), OTHER)).toBeUndefined()
      const target = await w.composedSession()
      let release: () => void = () => {}
      const under = trackProxySet(target, async () => await new Promise<void>((resolve) => { release = resolve }), undefined, { mode: 'system' })
      expect(w.fence(target, OTHER)).toEqual({ kind: 'sign-in' })
      release()
      await under
    })

    it('holds as before once the bridge is tried again', async () => {
      const w = world()
      const target = await w.session({ mode: 'system' })
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
    })
  })

  describe('a name front that did not start', () => {
    it('leaves no composed config to be set, so the sessions hold what the fence holds', async () => {
      const w = world()
      const target = await w.session({ mode: 'system' })
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
    })
  })

  describe('a router that moved before the next pass applied', () => {
    it('holds a name the old script knows nothing of, until the session is set to the script of the new routing', async () => {
      const w = world(false)
      const old = await w.composedSession()
      expect(w.fence(old, 'x.newtld'), 'on the engine path').toBeUndefined()
      w.router.setGroups([group('eth', [integration('ens')]), group('mapped', [integration('m')]), group('pending', [integration('p')]), group('newtld', [integration('n')])])
      expect(w.fence(old, 'x.newtld'), 'the router moved and the session still runs the old script').toEqual({ kind: 'uncarried' })
      expect(w.fence(old, PENDING), 'the old script already knows this one, and the namespace is still claimed since launch').toEqual({ kind: 'pending', namespace: '.pending' })
      expect(w.fence(await w.composedSession(), 'x.newtld'), 'once set to the new script').toBeUndefined()
    })

    it('holds every other name once `*` moves above Chromium, until the session takes the script made for it', async () => {
      const w = world(false)
      const old = await w.composedSession()
      expect(w.fence(old, OTHER)).toBeUndefined()
      w.router.setGroups([group('eth', [integration('ens')]), group('*', [integration('any'), ENGINE])])
      expect(w.fence(old, OTHER)).toEqual({ kind: 'uncarried' })
      expect(w.fence(await w.composedSession(), OTHER)).toBeUndefined()
    })
  })

  describe('a session whose proxy is being set', () => {
    it('holds a name while the set is under way, and carries it once the set ends on the script', async () => {
      const w = world()
      const target = await w.composedSession()
      let release: () => void = () => {}
      const under = trackProxySet(target, async () => await new Promise<void>((resolve) => { release = resolve }), undefined, w.compose())
      expect(w.fence(target, OTHER)).toEqual({ kind: 'uncarried' })
      release()
      await under
      expect(w.fence(target, OTHER)).toBeUndefined()
    })

    it('holds a name after a set that ran past the wait for it, since nobody knows which proxy the session has', async () => {
      const w = world()
      const target = await w.composedSession()
      let release: () => void = () => {}
      const late = trackProxySet(target, async () => await new Promise<void>((resolve) => { release = resolve }), 1, w.compose())
      await new Promise((resolve) => { setTimeout(resolve, 30) })
      release()
      await late
      const slow = await w.composedSession()
      expect(w.fence(slow, OTHER)).toBeUndefined()
    })

    it('holds the name while a session on a tunnel is moving, as one that may follow the computer', async () => {
      const w = world()
      const target = await w.session({ mode: 'system' })
      w.tunnelled.add(target)
      expect(w.fence(target, OTHER), 'on a tunnel').toBeUndefined()
      let release: () => void = () => {}
      const moving = trackProxySet(target, async () => await new Promise<void>((resolve) => { release = resolve }), undefined, { mode: 'system' })
      expect(w.fence(target, OTHER), 'on its way out of it').toEqual({ kind: 'uncarried' })
      release()
      await moving
    })
  })

  describe('a session on a tunnel', () => {
    it('leaves a name on the integration path to its front, and holds a name under a claimed namespace the launch did not map as it always did', async () => {
      const w = world()
      const target = await w.session({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:9' })
      w.tunnelled.add(target)
      expect(w.fence(target, OTHER)).toBeUndefined()
      expect(w.fence(target, PENDING)).toEqual({ kind: 'pending', namespace: '.pending' })
      expect(w.fence(target, MAPPED)).toBeUndefined()
    })
  })

  describe('every spelling of a name', () => {
    it.each(['SHOP.ANYTHING', 'shop.anything.', 'shop.anything..', 'a..anything', 'shop.anything..x'])('is held in a session that holds no script, and carried in one on the script: %s', async (host) => {
      const w = world()
      expect(w.fence(await w.session({ mode: 'system' }), host)).toEqual({ kind: 'uncarried' })
      expect(w.fence(await w.composedSession(), host)).toBeUndefined()
    })

    it.each(['SITE.PENDING', 'site.pending.', 'site.pending..', 'a..pending', 'site.pending..x'])('is held for the restart in a session that holds no script: %s', async (host) => {
      const w = world()
      expect(w.fence(await w.session({ mode: 'system' }), host)).toEqual({ kind: 'pending', namespace: '.pending' })
    })
  })
})

describe('a computer with no group above Chromium for the other names', () => {
  it('holds nothing that is not claimed: every other name is the engine\'s', async () => {
    const w = world(false)
    expect(w.fence(await w.session({ mode: 'system' }), OTHER)).toBeUndefined()
  })
})
