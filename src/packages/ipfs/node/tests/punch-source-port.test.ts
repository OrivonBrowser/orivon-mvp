// The port a publishing node may dial from, as the start options carry it to the host: honoured only for a node that is started to punch a hole, which
// listens on nothing, and the same port the node is given as `--punch-port`.

import { describe, expect, it } from 'vitest'
import { nodeArguments, punchSourcePort } from '../config.js'
import { IPFS_NODE } from '../../../../protocols/ipfs-node/kind.js'
import { PUNCH_PORT_OPTION, featureOptions, publishPortOptions, punchModeOptions, punchPortOptions, routingOptions } from '../../../../protocols/ipfs-node/protocol.js'
import { keepAnnouncedOptions } from '../../../../protocols/ipfs-node/relay.js'

const LISTEN = 51_234
const PUNCH = 52_000
const can = { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys', 'punch']) }
const publishing = { ...can, ...publishPortOptions(LISTEN), ...punchPortOptions(PUNCH) }
const punching = { ...publishing, ...punchModeOptions(true) }

describe('the port a publishing node may dial from', () => {
  it('is the option main set, while the node is started to punch and listens on nothing', () => {
    expect(punchSourcePort({ options: punching })).toBe(PUNCH)
    expect(IPFS_NODE.sourcePort?.({ options: punching } as never)).toBe(PUNCH)
  })

  it('is stated as one option, and none for no port', () => {
    expect(punchPortOptions(PUNCH)).toEqual({ [PUNCH_PORT_OPTION]: String(PUNCH) })
    expect(punchPortOptions(undefined)).toEqual({})
  })

  it('is none while the node listens on the port the router mapped, which dials from the ports the system picks', () => {
    expect(punchSourcePort({ options: publishing })).toBeUndefined()
  })

  it('is none when the node has no way to be reached, whatever the options say', () => {
    expect(punchSourcePort({ options: { ...can, ...punchPortOptions(PUNCH), ...punchModeOptions(false) } })).toBeUndefined()
    expect(punchSourcePort({ options: { ...punching, ...keepAnnouncedOptions(false) } })).toBeUndefined()
    expect(punchSourcePort({ options: { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']), ...publishPortOptions(LISTEN), ...punchPortOptions(PUNCH), ...punchModeOptions(true) } })).toBeUndefined()
    expect(punchSourcePort({})).toBeUndefined()
  })

  it('is none for a node that follows a tunnel, which cannot choose the port it connects from', () => {
    expect(punchSourcePort({ options: punching, routed: true })).toBeUndefined()
    expect(IPFS_NODE.sourcePort?.({ options: punching, routed: true } as never)).toBeUndefined()
  })

  it('is none when it is the port the router was asked to forward: a port is dialled from or listened on, never both', () => {
    expect(punchSourcePort({ options: { ...can, ...publishPortOptions(LISTEN), ...punchPortOptions(LISTEN), ...punchModeOptions(true) } })).toBeUndefined()
  })

  it.each(['', '0', '80', '1023', '65536', '99999', '052000', '5200x', '-52000', '52000.5', ' 52000', '5'.repeat(30)])('refuses an option that is not a port from 1024 to 65535: %j', (text) => {
    expect(punchSourcePort({ options: { ...can, ...punchModeOptions(true), [PUNCH_PORT_OPTION]: text } })).toBeUndefined()
  })

  it.each([1024, 52_000, 65_535])('takes the port %i', (port) => {
    expect(punchSourcePort({ options: { ...can, ...publishPortOptions(LISTEN), ...punchModeOptions(true), ...punchPortOptions(port) } })).toBe(port)
  })

  it('is the node\'s own argument only when it punches: a node that listens is not told it', () => {
    const listening = nodeArguments({ apiPort: 24_242, options: publishing })
    expect(listening).toEqual(nodeArguments({ apiPort: 24_242, options: { ...can, ...publishPortOptions(LISTEN) } }))
    expect(listening.join(' ')).not.toContain(String(PUNCH))
    expect(listening).not.toContain('--punch-port')
    const punches = nodeArguments({ apiPort: 24_242, options: punching })
    expect(punches).toContain('--punch-port')
    expect(punches.join(' ')).not.toContain(String(LISTEN))
  })
})
