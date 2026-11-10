// The port a publishing node may dial from, as the start options carry it to the host: the same switch as the port it listens on, never the node's own
// arguments (the node is not told it).

import { describe, expect, it } from 'vitest'
import { nodeArguments, punchSourcePort } from '../config.js'
import { IPFS_NODE } from '../kind.js'
import { PUNCH_PORT_OPTION, featureOptions, publishPortOptions, punchPortOptions, routingOptions } from '../protocol.js'
import { keepAnnouncedOptions } from '../relay.js'

const LISTEN = 51_234
const PUNCH = 52_000
const can = { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']) }
const publishing = { ...can, ...publishPortOptions(LISTEN), ...punchPortOptions(PUNCH) }

describe('the port a publishing node may dial from', () => {
  it('is the option main set, while the node listens on its own port', () => {
    expect(punchSourcePort({ options: publishing })).toBe(PUNCH)
    expect(IPFS_NODE.sourcePort?.({ options: publishing } as never)).toBe(PUNCH)
  })

  it('is stated as one option, and none for no port', () => {
    expect(punchPortOptions(PUNCH)).toEqual({ [PUNCH_PORT_OPTION]: String(PUNCH) })
    expect(punchPortOptions(undefined)).toEqual({})
  })

  it('is none when the node listens nowhere, whatever the options say', () => {
    expect(punchSourcePort({ options: { ...can, ...punchPortOptions(PUNCH) } })).toBeUndefined()
    expect(punchSourcePort({ options: { ...publishing, ...keepAnnouncedOptions(false) } })).toBeUndefined()
    expect(punchSourcePort({ options: { ...routingOptions(true), ...featureOptions(['add', 'pin', 'car']), ...publishPortOptions(LISTEN), ...punchPortOptions(PUNCH) } })).toBeUndefined()
    expect(punchSourcePort({})).toBeUndefined()
  })

  it('is none for a node that follows a tunnel, which cannot choose the port it connects from', () => {
    expect(punchSourcePort({ options: publishing, routed: true })).toBeUndefined()
    expect(IPFS_NODE.sourcePort?.({ options: publishing, routed: true } as never)).toBeUndefined()
  })

  it('is none when it is the port the node listens on', () => {
    expect(punchSourcePort({ options: { ...can, ...publishPortOptions(LISTEN), ...punchPortOptions(LISTEN) } })).toBeUndefined()
  })

  it.each(['', '0', '80', '1023', '65536', '99999', '052000', '5200x', '-52000', '52000.5', ' 52000', '5'.repeat(30)])('refuses an option that is not a port from 1024 to 65535: %j', (text) => {
    expect(punchSourcePort({ options: { ...can, ...publishPortOptions(LISTEN), [PUNCH_PORT_OPTION]: text } })).toBeUndefined()
  })

  it.each([1024, 52_000, 65_535])('takes the port %i', (port) => {
    expect(punchSourcePort({ options: { ...can, ...publishPortOptions(LISTEN), ...punchPortOptions(port) } })).toBe(port)
  })

  it('is not an argument of the node: its arguments are the same with it as without', () => {
    const without = nodeArguments({ apiPort: 24_242, options: { ...can, ...publishPortOptions(LISTEN) } })
    const withIt = nodeArguments({ apiPort: 24_242, options: publishing })
    expect(withIt).toEqual(without)
    expect(withIt.join(' ')).not.toContain(String(PUNCH))
    expect(withIt.join(' ')).not.toContain('punch')
  })
})
