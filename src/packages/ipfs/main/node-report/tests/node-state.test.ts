import { afterEach, describe, expect, it } from 'vitest'
import { clearReportSections, packageSections } from '../../../../../main/diagnostics/package-sections.js'
import type { LocalNodeState } from '../../../../../protocols/local-node/protocol.js'
import { IPFS_NODE_MISSING, ipfsNodeSwitchedOff } from '../../node-subsystem.js'
import { nodeStateOf } from '../node-state.js'
import { createPublishSection } from '../publish-section.js'

afterEach(() => { clearReportSections() })

const stated = (node: () => LocalNodeState): unknown => {
  const section = createPublishSection()
  section.install('ipfs')
  section.follow({ relaySet: () => false, portOpens: () => false, node })
  return packageSections().ipfs?.['node']
}

describe('what the node is doing, in the package\'s section of the report', () => {
  it('states the state and the peers it counts', () => {
    expect(stated(() => ({ state: 'ready', peers: 12 }))).toEqual({ state: 'ready', peers: 12 })
    clearReportSections()
    expect(stated(() => ({ state: 'starting' }))).toEqual({ state: 'starting' })
  })

  it('tells each reason apart by a closed word', () => {
    const words: Array<readonly [string, string]> = [
      [ipfsNodeSwitchedOff(true), 'switched-off'],
      [ipfsNodeSwitchedOff(false), 'switched-off'],
      ['a test build serves IPFS from its own endpoints', 'test-build'],
      [IPFS_NODE_MISSING, 'not-installed'],
      ['My node is turned off in Integrations', 'turned-off'],
      ['port 4001 is held by another program or integration, so My node cannot take it', 'port-held']
    ]
    for (const [reason, word] of words) expect(nodeStateOf({ state: 'off', reason }), reason).toEqual({ state: 'off', reason: word })
  })

  it('carries no sentence, name or address, whatever the node says', () => {
    const secret = 'https://mine.secret-site.eth/home/ann/key-abc123'
    const out = stated(() => ({ state: secret, reason: `the file is missing from ${secret}`, peers: secret }) as unknown as LocalNodeState)
    expect(out).toEqual({ state: 'other', reason: 'other' })
  })

  it('states no group while the node cannot be read', () => {
    expect(stated(() => { throw new Error('no node') })).toBeUndefined()
  })
})
