// IPFS_0_3's and SWARM_0_3's reads of what changes: `nameGet` and `resolve` of an IPNS name, and `feedGet` of a Swarm feed, in the read group beside the functions of the earlier version.
import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()
const byCode = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)

describe('IPFS_0_3', () => {
  const name = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'

  it('holds every function of IPFS_0_2 in the same groups, and reads a name in the read group the browser does not answer alone', () => {
    expect([...registry.functionsFor('IPFS_0_3', ['read'])].sort()).toEqual(['get', 'nameGet', 'resolve', 'stat'])
    expect([...registry.functionsFor('IPFS_0_3', ['store'])].sort()).toEqual([...registry.functionsFor('IPFS_0_2', ['store'])].sort())
    expect([...registry.groupsFor('IPFS_0_3')].sort()).toEqual([...registry.groupsFor('IPFS_0_2')].sort())
    expect(registry.isCoreAnswered('IPFS_0_3', 'read')).toBe(false)
    expect(registry.riskOf('IPFS_0_3', 'read')).toBe(registry.riskOf('IPFS_0_2', 'read'))
    for (const fn of ['nameGet', 'resolve']) expect(registry.needsConfirmation('IPFS_0_3', fn), fn).toBe(false)
  })

  it('says in the words of the read group that the names asked for are seen by peers, which the same group of IPFS_0_2 does not', () => {
    expect(byCode('IPFS_0_3')?.groups['read']?.learns).toMatch(/names/)
    expect(byCode('IPFS_0_2')?.groups['read']?.learns).not.toMatch(/names/)
  })

  it('takes a name and an optional path, and refuses a call with more, fewer or longer arguments', () => {
    expect(registry.checkCall('IPFS_0_3', 'nameGet', [name]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_3', 'nameGet', [name, 'deep/note.txt']).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_3', 'nameGet', []).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_3', 'nameGet', [name, 'a', 'b']).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_3', 'nameGet', ['x'.repeat(129)]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_3', 'nameGet', [name, 'x'.repeat(1025)]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_3', 'resolve', [name]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_3', 'resolve', [name, 'a']).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_3', 'resolve', []).ok).toBe(false)
  })

  it('answers the bytes of a file for nameGet and a content id with the sequence of the record for resolve', () => {
    expect(registry.checkResult('IPFS_0_3', 'nameGet', new Uint8Array(4_194_304)).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_3', 'nameGet', new Uint8Array(4_194_305)).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_3', 'nameGet', 'text').ok).toBe(false)
    expect(registry.checkResult('IPFS_0_3', 'resolve', { cid: 'bafy', sequence: 3 }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_3', 'resolve', { cid: 'bafy' }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_3', 'resolve', { sequence: 3 }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_3', 'resolve', { cid: 'bafy', sequence: -1 }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_3', 'resolve', { cid: 'bafy', sequence: 1.5 }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_3', 'resolve', { cid: 'bafy', sequence: 2 ** 53 }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_3', 'resolve', 'bafy').ok).toBe(false)
  })

  it('leaves the two name reads out of IPFS_0_1 and IPFS_0_2, which are immutable once published', () => {
    for (const code of ['IPFS_0_1', 'IPFS_0_2']) {
      expect(registry.functionsFor(code, ['read'])).not.toContain('nameGet')
      expect(registry.functionsFor(code, ['read'])).not.toContain('resolve')
    }
  })
})

describe('SWARM_0_3', () => {
  const reference = 'ef'.repeat(32)

  it('holds every function of SWARM_0_2 in the same groups, and reads the newest update of a feed in the read group', () => {
    expect([...registry.functionsFor('SWARM_0_3', ['read'])].sort()).toEqual(['feedGet', 'get'])
    expect([...registry.functionsFor('SWARM_0_3', ['publish'])].sort()).toEqual([...registry.functionsFor('SWARM_0_2', ['publish'])].sort())
    expect(registry.isCoreAnswered('SWARM_0_3', 'read')).toBe(false)
    expect(registry.isCoreAnswered('SWARM_0_3', 'publish')).toBe(true)
    expect(registry.riskOf('SWARM_0_3', 'read')).toBe(registry.riskOf('SWARM_0_2', 'read'))
    expect(registry.needsConfirmation('SWARM_0_3', 'feedGet')).toBe(false)
    expect(registry.functionsFor('SWARM_0_2', ['read'])).not.toContain('feedGet')
  })

  it('takes a reference and an optional path, and answers bytes within the read limit', () => {
    expect(registry.checkCall('SWARM_0_3', 'feedGet', [reference]).ok).toBe(true)
    expect(registry.checkCall('SWARM_0_3', 'feedGet', [reference, 'data.txt']).ok).toBe(true)
    expect(registry.checkCall('SWARM_0_3', 'feedGet', []).ok).toBe(false)
    expect(registry.checkCall('SWARM_0_3', 'feedGet', [reference, 'a', 'b']).ok).toBe(false)
    expect(registry.checkCall('SWARM_0_3', 'feedGet', ['x'.repeat(129)]).ok).toBe(false)
    expect(registry.checkResult('SWARM_0_3', 'feedGet', new Uint8Array(4_194_304)).ok).toBe(true)
    expect(registry.checkResult('SWARM_0_3', 'feedGet', new Uint8Array(4_194_305)).ok).toBe(false)
    expect(registry.checkResult('SWARM_0_3', 'feedGet', 'text').ok).toBe(false)
  })
})
