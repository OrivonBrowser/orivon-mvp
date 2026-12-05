import { describe, expect, it } from 'vitest'
import { kindNamed } from '../kinds.js'
import { envName } from '../protocol.js'

describe('kindNamed', () => {
  it('finds no kind: every node this build ships is an installed integration\'s page, not a process the browser forks', () => {
    expect(kindNamed('swarm-node')).toBeUndefined()
    expect(kindNamed('ipfs-node')).toBeUndefined()
    expect(kindNamed('nothing-node')).toBeUndefined()
    expect(kindNamed('')).toBeUndefined()
  })
})

describe('envName', () => {
  it('writes a kind\'s variable as ORIVON_<NAME>_<SUFFIX>', () => {
    expect(envName('swarm-node', 'DIR')).toBe('ORIVON_SWARM_NODE_DIR')
    expect(envName('swarm-node', 'LOG')).toBe('ORIVON_SWARM_NODE_LOG')
    expect(envName('ipfs-node', 'DIR')).toBe('ORIVON_IPFS_NODE_DIR')
  })
})
