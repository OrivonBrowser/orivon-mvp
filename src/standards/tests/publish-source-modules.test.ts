import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'
import type { FunctionSpec, GroupSpec, StandardModule } from '../module-format.js'

const registry = createOfficialRegistry()
const moduleOf = (code: string): StandardModule => OFFICIAL_MODULES.find((module) => module.code === code) as StandardModule

describe('SWARM_0_4: the files go in, never an IPFS content id', () => {
  const swarm = moduleOf('SWARM_0_4')
  const argsOf = (name: string): readonly string[] => (swarm.functions[name] as FunctionSpec).args.map((arg) => arg.name)

  it('is pinned in the official modules and read as a whole by the registry', () => {
    expect(registry.lookup('SWARM_0_4')).not.toBeNull()
    expect(registry.groupsFor('SWARM_0_4')).toEqual(['read', 'publish', 'keep', 'scan'])
  })

  it('stages the archive in chunks no larger than a call carries, and uploads by the id it was staged under', () => {
    expect(argsOf('uploadBegin')).toEqual(['uploadId', 'totalBytes'])
    expect(argsOf('uploadChunk')).toEqual(['uploadId', 'bytes'])
    expect(argsOf('upload')).toEqual(['uploadId'])
    expect(swarm.functions['uploadChunk']?.args[1]?.type).toEqual({ kind: 'bytes', maxBytes: 983040 })
    expect(swarm.functions['uploadBegin']?.args[1]?.type).toMatchObject({ kind: 'integer', min: 1, max: 64 * 1024 * 1024 })
  })

  it('takes no content id anywhere: a Swarm reference is what pin, unpin and a feed name', () => {
    for (const [name, fn] of Object.entries(swarm.functions)) {
      expect(fn.args.map((arg) => arg.name), `${name} names no cid`).not.toContain('cid')
    }
    expect(argsOf('pin')).toEqual(['reference'])
    expect(argsOf('unpin')).toEqual(['reference'])
    expect(argsOf('feedUpdate')).toEqual(['label', 'reference'])
  })

  it('answers publish from no one the core is: the group is the integration\'s, and so are keep and scan', () => {
    for (const group of ['publish', 'keep', 'scan']) expect(registry.isCoreAnswered('SWARM_0_4', group), group).toBe(false)
    expect(registry.isBrowserOnly('SWARM_0_4', 'scan')).toBe(true)
    for (const group of ['read', 'publish', 'keep']) expect(registry.isBrowserOnly('SWARM_0_4', group), group).toBe(false)
  })

  it('asks the person at every upload, reading its files through the group scan, and for a feed update by its reference', () => {
    expect(registry.confirmFor('SWARM_0_4', 'upload', ['up-1'])).toMatchObject({
      group: 'publish',
      risk: 7,
      address: undefined,
      scan: false,
      source: { by: 'up-1', group: 'scan', list: 'stagedList', read: 'stagedRead' }
    })
    const update = registry.confirmFor('SWARM_0_4', 'feedUpdate', ['site', 'ab'.repeat(32)])
    expect(update).toMatchObject({ group: 'publish', address: 'ab'.repeat(32), scan: false })
    expect(update).not.toHaveProperty('source')
    for (const fn of ['uploadBegin', 'uploadChunk', 'feedCreate', 'batches']) expect(registry.confirmFor('SWARM_0_4', fn, fn === 'batches' ? [] : ['x', 1]), fn).toBeNull()
  })

  it('keeps and releases references without a question, as IPFS keeps a content id', () => {
    for (const fn of ['pin', 'unpin', 'pins']) expect(registry.confirmFor('SWARM_0_4', fn, fn === 'pins' ? [] : ['a'.repeat(64)]), fn).toBeNull()
    expect(registry.riskOf('SWARM_0_4', 'keep')).toBe(4)
  })

  it('reads a staged archive by an id and a path, at most 4 MiB a file, from a group no site can ask for', () => {
    expect(argsOf('stagedList')).toEqual(['uploadId', 'path'])
    expect(argsOf('stagedRead')).toEqual(['uploadId', 'path'])
    expect(swarm.functions['stagedRead']?.result).toEqual({ kind: 'bytes', maxBytes: 4 * 1024 * 1024 })
    expect(registry.groupsFor('SWARM_0_4').filter((group) => !registry.isBrowserOnly('SWARM_0_4', group))).toEqual(['read', 'publish', 'keep'])
  })

  it('marks the group whose calls make feed keys as the one whose calls are handed the key scope', () => {
    expect((swarm.groups['publish'] as GroupSpec).lastingKeys).toBe(true)
    for (const group of ['read', 'keep', 'scan']) expect((swarm.groups[group] as GroupSpec).lastingKeys, group).toBeUndefined()
  })
})

describe('IPFS_0_2 and IPFS_0_3: the check reads what a publish names through a group of its own', () => {
  for (const code of ['IPFS_0_2', 'IPFS_0_3']) {
    const ipfs = moduleOf(code)

    it(`${code}: the marks of publish and address say where the files of a content id are read, and the group is the browser's`, () => {
      expect(registry.confirmFor(code, 'provide', ['bafy-one'])).toMatchObject({ address: 'bafy-one', scan: false, source: { by: 'bafy-one', group: 'scan', list: 'keptList', read: 'keptRead' } })
      expect(registry.confirmFor(code, 'namePublish', ['label', 'bafy-one'])).toMatchObject({ address: 'bafy-one', source: { by: 'bafy-one', group: 'scan', list: 'keptList', read: 'keptRead' } })
      expect(registry.isBrowserOnly(code, 'scan')).toBe(true)
      expect(registry.groupsFor(code).filter((group) => !registry.isBrowserOnly(code, group))).not.toContain('scan')
    })

    it(`${code}: the browser still answers publish, address and scan, so no integration is asked for what only the browser reads`, () => {
      for (const group of ['publish', 'address', 'scan']) expect(registry.isCoreAnswered(code, group), group).toBe(true)
      expect(registry.functionsFor(code, registry.groupsFor(code).filter((group) => !registry.isCoreAnswered(code, group))), 'an integration answers no function of the scan group').not.toContain('keptList')
    })

    it(`${code}: the groups whose calls make or list keys carry the flag, and no other`, () => {
      const flagged = Object.entries(ipfs.groups).filter(([, group]) => (group as GroupSpec).lastingKeys === true).map(([id]) => id).sort()
      expect(flagged).toEqual(['address', 'publish'])
    })
  }
})
