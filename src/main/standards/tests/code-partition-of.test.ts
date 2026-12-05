// What the stamp of a site's space is handed for: a write through a module that reaches a store of files is a keep, a read and a write through any other module are not, and a call the browser or
// an integration made for itself serves no site and is handed none.
import { describe, expect, it, vi } from 'vitest'
import { codePartitionOf } from '../code-partition-of.js'

const SITE = 'https://app.example'
const STAMP = 'a'.repeat(43)

function supplier () {
  const verifierCodePartition = vi.fn((_principal: string, _origin?: string, _sender?: number, _keeping?: boolean) => STAMP)
  return { verifierCodePartition, partitionOf: codePartitionOf({ verifierCodePartition }, () => {}) }
}

describe('codePartitionOf', () => {
  it('asks for a keep when a site writes through a module that reaches a store of files', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    expect(partitionOf({ caller: SITE } as never, { code: 'IPFS_0_1', writes: true })).toBe(STAMP)
    expect(verifierCodePartition).toHaveBeenLastCalledWith(SITE, SITE, undefined, true)
  })

  it('asks for none when the call only reads, or writes through a module that reaches no store of files', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    partitionOf({ caller: SITE } as never, { code: 'IPFS_0_1', writes: false })
    expect(verifierCodePartition).toHaveBeenLastCalledWith(SITE, SITE, undefined, false)
    partitionOf({ caller: SITE } as never, { code: 'ETH_NET_0_1', writes: true })
    expect(verifierCodePartition).toHaveBeenLastCalledWith(SITE, SITE, undefined, false)
  })

  it('hands no stamp to a call the browser or an integration made on its own behalf, and records nothing', () => {
    const { partitionOf, verifierCodePartition } = supplier()
    expect(partitionOf({ caller: 'internal:verifier' } as never, { code: 'IPFS_0_1', writes: true })).toBeUndefined()
    expect(partitionOf({ caller: 'integration:https://resolver.example#res' } as never, { code: 'IPFS_0_1', writes: true })).toBeUndefined()
    expect(verifierCodePartition).not.toHaveBeenCalled()
  })
})
