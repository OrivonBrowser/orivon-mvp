import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { firstAnswering, followedCodeOf } from '../followed-code.js'
import type { FollowedCode } from '../followed-code.js'
import type { CodeProvider } from '../standard-router.js'
import type { StandardsService } from '../standards-service.js'

const view = createStandardRegistry(OFFICIAL_MODULES).asView()

/** A declaration of a network node that reads `codes`, declaring `servers` as `https.connect` patterns (none: no network kind). */
const node = (codes: readonly string[], servers: readonly string[] = []): Integration => ({
  type: 'network-node', id: 'feed', name: 'Feed', uses: codes.map((code) => ({ code })), ...(servers.length === 0 ? {} : { capabilities: { net: { https: { connect: [...servers] } } } })
}) as never as Integration

describe('the network code an integration follows', () => {
  it('is the one network code a declaration reads when it declares no network kind, however many profiles of it it reads', () => {
    const one = followedCodeOf(node(['ETH_NET_0_1_READONLY']), view)
    expect(one?.code).toBe('ETH_NET_0_1')
    expect(one?.groups.length).toBeGreaterThan(0)
    const both = followedCodeOf(node(['ETH_NET_0_1_READONLY', 'ETH_NET_0_1']), view)
    expect(both?.code).toBe('ETH_NET_0_1')
    expect(both?.groups.length).toBeGreaterThanOrEqual(one?.groups.length ?? 0)
  })

  it('is nothing for a declaration that declares a network kind, as it reaches servers of its own', () => {
    expect(followedCodeOf(node(['ETH_NET_0_1_READONLY'], ['rpc.example:443']), view)).toBeUndefined()
  })

  it('is nothing for a declaration that declares any network capability, a fetch or a web member as much as a socket kind', () => {
    for (const capabilities of [{ fetch: ['https://feed.example/'] }, { web: ['feed.example'] }, { net: {} }]) {
      expect(followedCodeOf({ ...node(['ETH_NET_0_1_READONLY']), capabilities } as never as Integration, view)).toBeUndefined()
    }
  })

  it('is nothing when it reads no network code, a code the registry does not hold, or more than one network code', () => {
    expect(followedCodeOf(node([]), view)).toBeUndefined()
    expect(followedCodeOf(node(['NAMES_0_1']), view)).toBeUndefined()
    expect(followedCodeOf(node(['NOPE_0_1']), view)).toBeUndefined()
    expect(followedCodeOf(node(['ETH_NET_0_1_READONLY', 'BTC_NET_0_1']), view)).toBeUndefined()
  })
})

describe('the provider that answers a followed code for the browser', () => {
  const provider = (id: string, groups?: readonly string[]): CodeProvider => ({
    id, name: id, where: 'here', codes: ['ETH_NET_0_1'], ...(groups === undefined ? {} : { groups: { ETH_NET_0_1: groups } }), call: async () => await Promise.resolve(null)
  })
  const followed: FollowedCode = { code: 'ETH_NET_0_1', groups: ['read'] }
  const standardsOf = (order: readonly CodeProvider[]): Pick<StandardsService, 'providers'> => ({
    providers: { providersFor: (code: string, caller: string | undefined) => code === 'ETH_NET_0_1' && caller === 'internal:browser' ? order : [] } as never as StandardsService['providers']
  })

  it('is the first of the person\'s order that answers the groups, read each time the order is', () => {
    let order = [provider('light', ['write']), provider('helios'), provider('node')]
    const standards = { providers: { providersFor: () => order } } as never as Pick<StandardsService, 'providers'>
    const answering = firstAnswering(standards, followed)
    expect(answering()).toBe('helios')
    order = [provider('node'), provider('helios')]
    expect(answering()).toBe('node')
    order = []
    expect(answering()).toBeUndefined()
  })

  it('is never the integration that follows it', () => {
    const answering = firstAnswering(standardsOf([provider('mine'), provider('helios')]), followed, 'mine')
    expect(answering()).toBe('helios')
    expect(firstAnswering(standardsOf([provider('mine')]), followed, 'mine')()).toBeUndefined()
  })
})
