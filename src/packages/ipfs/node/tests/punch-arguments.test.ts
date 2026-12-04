// When the node is started to listen on the router's port and when to punch a hole, as its arguments say. The start options carry two ports (the one the
// router is asked to forward and the one the node dials from) and a word that the router mapped none; the kind decides, from the manifest's features and
// the tunnel, which of `--p2p-port` and `--punch-port` the node is given. Never both: the node refuses the pair.

import { describe, expect, it } from 'vitest'
import { nodeArguments, publishListenPort, publishPlanOf, punchSourcePort } from '../config.js'
import { IPFS_NODE } from '../../../../protocols/ipfs-node/kind.js'
import { PUBLISH_PUNCH_OPTION, featureOptions, publishPortOptions, punchModeOptions, punchPortOptions, routingOptions } from '../../../../protocols/ipfs-node/protocol.js'
import { keepAnnouncedOptions, relayOptions } from '../../../../protocols/ipfs-node/relay.js'

const LISTEN = 51_234
const PUNCH = 52_000
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const KEPT = { value: 'ab'.repeat(24), kept: true } as const
const PUNCHES = ['add', 'pin', 'car', 'publish', 'sealed-keys', 'punch']
const OLDER = ['add', 'pin', 'car', 'publish', 'sealed-keys']

const optionsOf = (features: readonly string[], over: Record<string, string> = {}): Record<string, string> => ({ ...routingOptions(false), ...featureOptions(features), ...over })
const ports = { ...publishPortOptions(LISTEN), ...punchPortOptions(PUNCH) }
const unmapped = { ...ports, ...punchModeOptions(true) }
const argsOf = (options: Record<string, string>, routed?: boolean): string[] => nodeArguments({ apiPort: 24_242, options, secret: KEPT, ...(routed === true ? { routed: true as const } : {}) })
/** The arguments between `--publish` and the key argument: the way the node is reached. */
const wayOf = (args: string[]): string[] => args.slice(args.indexOf('--publish') + 1, args.indexOf('--key-secret'))

describe('the way a publishing node is reached, as its arguments say', () => {
  it('listens on the port the router mapped, and punches nothing', () => {
    const args = argsOf(optionsOf(PUNCHES, ports))
    expect(wayOf(args)).toEqual(['--p2p-port', String(LISTEN)])
    expect(args).not.toContain('--punch-port')
  })

  it('punches from the port it dials from when the router mapped none, and listens nowhere', () => {
    const args = argsOf(optionsOf(PUNCHES, unmapped))
    expect(wayOf(args)).toEqual(['--punch-port', String(PUNCH)])
    expect(args).not.toContain('--p2p-port')
  })

  it('punches with the relay the person named as one of its places, and listens nowhere', () => {
    const args = argsOf(optionsOf(PUNCHES, { ...unmapped, ...relayOptions(RELAY) }))
    expect(wayOf(args)).toEqual(['--punch-port', String(PUNCH), '--relay', RELAY])
  })

  it('listens on the mapped port with the relay the person named, as it always did', () => {
    expect(wayOf(argsOf(optionsOf(PUNCHES, { ...ports, ...relayOptions(RELAY) })))).toEqual(['--p2p-port', String(LISTEN), '--relay', RELAY])
  })

  it('is given no punch flag by an older build that does not say it punches, and listens as before', () => {
    const args = argsOf(optionsOf(OLDER, unmapped))
    expect(wayOf(args)).toEqual(['--p2p-port', String(LISTEN)])
    expect(args).not.toContain('--punch-port')
    expect(args.join(' ')).not.toContain(String(PUNCH))
  })

  it('is given no punch flag by a build that names punch but not publishing, which does not publish at all', () => {
    for (const features of [['add', 'pin', 'car', 'punch'], ['add', 'pin', 'car', 'publish', 'punch'], ['add', 'pin', 'car', 'sealed-keys', 'punch']]) {
      const args = argsOf(optionsOf(features, unmapped))
      for (const flag of ['--publish', '--punch-port', '--p2p-port']) expect(args, features.join()).not.toContain(flag)
    }
  })

  it('punches for no node that follows a tunnel, which cannot choose the port it dials from, and listens for none', () => {
    const none = argsOf(optionsOf(PUNCHES, unmapped), true)
    for (const flag of ['--publish', '--punch-port', '--p2p-port']) expect(none).not.toContain(flag)
    const withRelay = argsOf(optionsOf(PUNCHES, { ...unmapped, ...relayOptions(RELAY) }), true)
    expect(wayOf(withRelay)).toEqual(['--relay', RELAY])
    expect(withRelay).not.toContain('--punch-port')
  })

  it('does not punch while the person has switched announcing off, whatever the options say', () => {
    const args = argsOf(optionsOf(PUNCHES, { ...unmapped, ...relayOptions(RELAY), ...keepAnnouncedOptions(false) }))
    for (const flag of ['--publish', '--punch-port', '--p2p-port', '--relay']) expect(args).not.toContain(flag)
  })

  it('listens, as it did, when the word says to punch and no port to dial from was handed over, or one that is not a port', () => {
    for (const text of [undefined, '', '0', '1023', '65536', 'x', '5200.5']) {
      const options = optionsOf(PUNCHES, { ...publishPortOptions(LISTEN), ...punchModeOptions(true), ...(text === undefined ? {} : { punchPort: text }) })
      const args = argsOf(options)
      expect(wayOf(args), String(text)).toEqual(['--p2p-port', String(LISTEN)])
      expect(args).not.toContain('--punch-port')
    }
  })

  it('has no way to be reached when the word says to punch and only the port to dial from is missing and there is no relay and no port', () => {
    expect(publishPlanOf(optionsOf(PUNCHES, punchModeOptions(true)))).toBeUndefined()
    expect(publishPlanOf(optionsOf(PUNCHES, { ...punchPortOptions(PUNCH) }))).toBeUndefined()
  })

  it('punches when it was handed only the port to dial from, as the word says the router mapped none', () => {
    const args = argsOf(optionsOf(PUNCHES, { ...punchPortOptions(PUNCH), ...punchModeOptions(true) }))
    expect(wayOf(args)).toEqual(['--punch-port', String(PUNCH)])
  })

  it('never gives the node both flags, over every combination of the options that decide it', () => {
    for (const features of [PUNCHES, OLDER, ['add', 'pin', 'car']]) for (const listen of [true, false]) for (const dial of [true, false]) for (const mode of [true, false]) for (const relay of [true, false]) for (const routed of [true, false]) for (const announced of [true, false]) {
      const options = optionsOf(features, { ...(listen ? publishPortOptions(LISTEN) : {}), ...(dial ? punchPortOptions(PUNCH) : {}), ...punchModeOptions(mode), ...(relay ? relayOptions(RELAY) : {}), ...keepAnnouncedOptions(announced) })
      const args = argsOf(options, routed)
      const label = JSON.stringify({ features: features.length, listen, dial, mode, relay, routed, announced })
      expect(args.includes('--p2p-port') && args.includes('--punch-port'), label).toBe(false)
      if (routed) expect(args.includes('--punch-port') || args.includes('--p2p-port'), label).toBe(false)
      if (!features.includes('punch')) expect(args, label).not.toContain('--punch-port')
      const config = { options, ...(routed ? { routed: true as const } : {}) }
      expect(publishListenPort(config) === undefined || punchSourcePort(config) === undefined, label).toBe(true)
    }
  })

  it('names the port the node dials from only in its arguments of a node that punches: the node listens on nothing then', () => {
    expect(IPFS_NODE.listenPort?.({ options: optionsOf(PUNCHES, unmapped) } as never)).toBeUndefined()
    expect(IPFS_NODE.sourcePort?.({ options: optionsOf(PUNCHES, unmapped) } as never)).toBe(PUNCH)
    expect(IPFS_NODE.listenPort?.({ options: optionsOf(PUNCHES, ports) } as never)).toBe(LISTEN)
    expect(IPFS_NODE.sourcePort?.({ options: optionsOf(PUNCHES, ports) } as never)).toBeUndefined()
  })

  it('states the word as one option, and none when the router mapped a port', () => {
    expect(punchModeOptions(true)).toEqual({ [PUBLISH_PUNCH_OPTION]: '1' })
    expect(punchModeOptions(false)).toEqual({})
  })
})
