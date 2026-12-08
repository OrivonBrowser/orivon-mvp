import { describe, expect, it } from 'vitest'
import { IPFS_NODE_DECLARATION } from '../../node/declaration.js'
import { IPFS_PINNING_DECLARATION, PINNING_CODE } from '../declaration.js'

describe('the pinning client\'s declaration', () => {
  it('is an integration of its own, with the grants pinning needs and no others', () => {
    expect(IPFS_PINNING_DECLARATION.type).toBe('network-node')
    expect(IPFS_PINNING_DECLARATION.codes).toEqual([PINNING_CODE])
    expect(IPFS_PINNING_DECLARATION.capabilities).toEqual({ net: { https: { connect: ['*:443'] }, tcp: { askConnect: true } }, secrets: {} })
    expect(IPFS_PINNING_DECLARATION.id).not.toBe(IPFS_NODE_DECLARATION.id)
  })

  it('opens no socket of its own, listens nowhere and is no node that runs in the background', () => {
    const net = IPFS_PINNING_DECLARATION.capabilities?.net
    expect(net?.tcp?.connect).toBeUndefined()
    expect(net?.tcp?.listen).toBeUndefined()
    expect(net?.udp).toBeUndefined()
    expect(IPFS_PINNING_DECLARATION.background).toBeUndefined()
    expect(IPFS_PINNING_DECLARATION.local).toBeUndefined()
  })
})
