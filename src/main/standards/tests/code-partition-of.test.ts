// What the stamp of a space is handed for: a write through a module that reaches a store of files is a keep, whoever makes it (the site, an integration inside its chain, an integration for itself),
// a read and a write through any other module are not, and a call the browser made for itself serves no space and is handed none.
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { CodeSpace } from '../../verifier/verifier-requests.js'
import { codePartitionOf } from '../code-partition-of.js'

const SITE = 'https://app.example'
const MIDDLE = integrationPrincipal('https://middle.example', 'middle') ?? ''
const STAMP = 'a'.repeat(43)

function supplier () {
  const verifierCodePartition = vi.fn((_space: CodeSpace) => STAMP)
  return { verifierCodePartition, partitionOf: codePartitionOf({ verifierCodePartition }, () => {}) }
}

describe('codePartitionOf', () => {
  it('asks for a keep when a site writes through a module that reaches a store of files', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    expect(partitionOf({ caller: SITE } as never, { code: 'IPFS_0_1', writes: true })).toBe(STAMP)
    expect(verifierCodePartition).toHaveBeenLastCalledWith({ principal: SITE, origin: SITE, webContentsId: undefined, keeping: true })
  })

  it('asks for none when the call only reads, or writes through a module that reaches no store of files', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    partitionOf({ caller: SITE } as never, { code: 'IPFS_0_1', writes: false })
    expect(verifierCodePartition).toHaveBeenLastCalledWith(expect.objectContaining({ principal: SITE, keeping: false }))
    partitionOf({ caller: SITE } as never, { code: 'ETH_NET_0_1', writes: true })
    expect(verifierCodePartition).toHaveBeenLastCalledWith(expect.objectContaining({ principal: SITE, keeping: false }))
  })

  it('asks for the keep of a write an integration makes inside a site\'s call, against the site at the root and for the pair', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    expect(partitionOf({ caller: MIDDLE, root: SITE, onBehalfOf: SITE, sender: 7 } as never, { code: 'IPFS_0_1', writes: true })).toBe(STAMP)
    expect(verifierCodePartition).toHaveBeenLastCalledWith({ principal: SITE, through: MIDDLE, origin: SITE, webContentsId: 7, keeping: true })
    partitionOf({ caller: MIDDLE, root: SITE, sender: 7 } as never, { code: 'IPFS_0_1', writes: false })
    expect(verifierCodePartition).toHaveBeenLastCalledWith(expect.objectContaining({ principal: SITE, through: MIDDLE, keeping: false }))
    partitionOf({ caller: MIDDLE, root: SITE, sender: 7 } as never, { code: 'ETH_NET_0_1', writes: true })
    expect(verifierCodePartition).toHaveBeenLastCalledWith(expect.objectContaining({ principal: SITE, through: MIDDLE, keeping: false }))
  })

  it('asks for the keep of a write an integration makes on its own behalf, in its own space', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    partitionOf({ caller: MIDDLE } as never, { code: 'IPFS_0_1', writes: true })
    expect(verifierCodePartition).toHaveBeenLastCalledWith({ principal: MIDDLE, origin: 'https://middle.example', webContentsId: undefined, keeping: true })
  })

  it('hands no stamp to a call the browser made for itself, and records nothing', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    expect(partitionOf({ caller: 'internal:verifier' } as never, { code: 'IPFS_0_1', writes: true })).toBeUndefined()
    expect(partitionOf({ caller: MIDDLE, root: 'internal:verifier' } as never, { code: 'IPFS_0_1', writes: true })).toBeUndefined()
    expect(verifierCodePartition).not.toHaveBeenCalled()
  })
})
