import { describe, expect, it } from 'vitest'
import { readCapabilities } from '../../../../loader/manifest/capabilities.js'
import { IPFS_NODE_DECLARATION } from '../../node/declaration.js'
import { IPFS_PINNING_DECLARATION, LOCAL_PINNING_PORT, PINNING_CODE } from '../declaration.js'

describe('the pinning client\'s declaration', () => {
  it('is an integration of its own, with the grants pinning needs and no others', () => {
    expect(IPFS_PINNING_DECLARATION.type).toBe('network-node')
    expect(IPFS_PINNING_DECLARATION.codes).toEqual([PINNING_CODE])
    expect(IPFS_PINNING_DECLARATION.capabilities).toEqual({ net: { https: { connect: ['*:443'] }, tcp: { connect: [`localhost:${String(LOCAL_PINNING_PORT)}`], askConnect: true } }, secrets: {} })
    expect(IPFS_PINNING_DECLARATION.id).not.toBe(IPFS_NODE_DECLARATION.id)
  })

  it('holds one address of this computer for a socket, is asked for any other at use, listens nowhere and is no node that runs in the background', () => {
    const net = IPFS_PINNING_DECLARATION.capabilities?.net
    expect(net?.tcp?.connect).toEqual(['localhost:9097'])
    expect(net?.tcp?.askConnect).toBe(true)
    expect(net?.tcp?.listen).toBeUndefined()
    expect(net?.udp).toBeUndefined()
    expect(IPFS_PINNING_DECLARATION.background).toBeUndefined()
    expect(IPFS_PINNING_DECLARATION.local).toBeUndefined()
  })

  it('is read by the loader as it is written: an address asked for at use is added to a list that is not empty', () => {
    const read = readCapabilities(IPFS_PINNING_DECLARATION.capabilities, 'capabilities')
    expect(read).toMatchObject({ net: { tcp: { connect: ['localhost:9097'], askConnect: true } } })
  })
})
