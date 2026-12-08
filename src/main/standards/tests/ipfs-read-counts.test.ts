import { describe, expect, it } from 'vitest'
import { IPFS_READ_ENDINGS, IPFS_READ_FUNCTIONS, ipfsReadsStated } from '../../diagnostics/ipfs-read-hook.js'
import { createIpfsReadCounts } from '../builtin-providers/ipfs-read-counts.js'
import type { IpfsReadEnding, IpfsReadFunction } from '../builtin-providers/ipfs-read-counts.js'

describe('the count of reads of the IPFS node', () => {
  it('starts at nothing for each ending of each function, and counts each apart', () => {
    const counts = createIpfsReadCounts()
    expect(Object.keys(counts.read())).toEqual([...IPFS_READ_FUNCTIONS])
    for (const fn of IPFS_READ_FUNCTIONS) expect(Object.keys(counts.read()[fn])).toEqual([...IPFS_READ_ENDINGS])
    counts.note('block', 'answered')
    counts.note('block', 'answered')
    counts.note('block', 'notFound')
    counts.note('providers', 'limit')
    counts.note('nameRecord', 'ended')
    const read = counts.read()
    expect(read.block).toMatchObject({ answered: 2, notFound: 1, limit: 0 })
    expect(read.providers).toMatchObject({ answered: 0, limit: 1 })
    expect(read.nameRecord).toMatchObject({ ended: 1, none: 0 })
  })

  it('counts only the functions and endings a report states, and a reading is a copy', () => {
    const counts = createIpfsReadCounts()
    counts.note('somewhere.eth' as IpfsReadFunction, 'answered')
    counts.note('block', 'bafy' as IpfsReadEnding)
    counts.note('block', 'unavailable')
    const read = counts.read()
    expect(IPFS_READ_FUNCTIONS.flatMap((fn) => IPFS_READ_ENDINGS.map((ending) => read[fn][ending])).reduce((all, count) => all + count, 0)).toBe(1)
    counts.note('block', 'unavailable')
    expect(read.block.unavailable).toBe(1)
  })

  it('is restated to the same words, so a reader that knows more cannot put it in a report', () => {
    const counts = createIpfsReadCounts()
    counts.note('providers', 'answered')
    const wider = { ...counts.read(), extra: { answered: 9 } } as ReturnType<typeof counts.read>
    expect(Object.keys(ipfsReadsStated(wider))).toEqual([...IPFS_READ_FUNCTIONS])
    expect(ipfsReadsStated(wider).providers.answered).toBe(1)
  })
})
