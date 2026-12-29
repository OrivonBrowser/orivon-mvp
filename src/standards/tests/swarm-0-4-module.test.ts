import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'
import type { FunctionSpec, GroupSpec, StandardModule } from '../module-format.js'

const registry = createOfficialRegistry()
const swarm = OFFICIAL_MODULES.find((module) => module.code === 'SWARM_0_4') as StandardModule
const argsOf = (name: string): readonly string[] => (swarm.functions[name] as FunctionSpec).args.map((arg) => arg.name)

describe('SWARM_0_4: the files go in, never an IPFS content id', () => {
  it('is pinned in the official modules, in the groups the design names and no other', () => {
    expect(registry.lookup('SWARM_0_4')).not.toBeNull()
    expect(registry.groupsFor('SWARM_0_4')).toEqual(['read', 'publish', 'keep'])
  })

  it('stages the archive in chunks no larger than a call carries, and uploads by the id it was staged under', () => {
    expect(argsOf('uploadBegin')).toEqual(['uploadId', 'totalBytes'])
    expect(argsOf('uploadChunk')).toEqual(['uploadId', 'bytes'])
    expect(argsOf('upload')).toEqual(['uploadId'])
    expect(swarm.functions['uploadChunk']?.args[1]?.type).toEqual({ kind: 'bytes', maxBytes: 983040 })
    expect(argsOf('uploadStatus')).toEqual(['uploadId'])
    expect(swarm.functions['uploadBegin']?.args[1]?.type).toMatchObject({ kind: 'integer', min: 1, max: 64 * 1024 * 1024 })
  })

  it('lets a site rejoin an upload through uploadStatus, which answers what upload answers, and says a second upload of an id already sent is invalid', () => {
    expect(swarm.functions['uploadStatus']?.group).toBe('publish')
    expect(swarm.functions['uploadStatus']?.result).toEqual(swarm.functions['upload']?.result)
    expect(swarm.behaviour?.text).toContain('A second upload of an id already sent is invalid')
  })

  it('takes no content id anywhere: a Swarm reference is what pin, unpin and a feed name', () => {
    for (const [name, fn] of Object.entries(swarm.functions)) expect(fn.args.map((arg) => arg.name), `${name} names no cid`).not.toContain('cid')
    expect(argsOf('pin')).toEqual(['reference'])
    expect(argsOf('unpin')).toEqual(['reference'])
    expect(argsOf('feedUpdate')).toEqual(['label', 'reference'])
  })

  it('is answered by an integration for every group, and by the browser for none, so nothing answers publish until a page provides it', () => {
    for (const group of ['read', 'publish', 'keep']) {
      expect(registry.isCoreAnswered('SWARM_0_4', group), group).toBe(false)
      expect(registry.isBrowserOnly('SWARM_0_4', group), group).toBe(false)
    }
  })

  it('asks the person at every upload and every feed creation, for a feed update by its reference, and reads nothing of what the files hold', () => {
    const upload = registry.confirmFor('SWARM_0_4', 'upload', ['up-1'])
    expect(upload).toMatchObject({ group: 'publish', risk: 7, address: undefined })
    expect(upload).not.toHaveProperty('scan')
    expect(registry.confirmFor('SWARM_0_4', 'feedUpdate', ['site', 'ab'.repeat(32)])).toMatchObject({ group: 'publish', address: 'ab'.repeat(32) })
    for (const fn of ['uploadBegin', 'uploadChunk']) expect(registry.confirmFor('SWARM_0_4', fn, ['x', 1]), fn).toBeNull()
    expect(registry.confirmFor('SWARM_0_4', 'uploadStatus', ['up-1']), 'a rejoin asks nothing').toBeNull()
    // A feed is asked about when it is made, by no address, so each creation is asked again, as each upload is.
    expect(registry.confirmFor('SWARM_0_4', 'feedCreate', ['my-site'])).toMatchObject({ group: 'publish', risk: 7, address: undefined })
    expect(registry.confirmFor('SWARM_0_4', 'batches', []), 'batches').toBeNull()
  })

  it('keeps and releases references without a question, as IPFS keeps a content id', () => {
    for (const fn of ['pin', 'unpin', 'pins']) expect(registry.confirmFor('SWARM_0_4', fn, fn === 'pins' ? [] : ['a'.repeat(64)]), fn).toBeNull()
    expect(registry.riskOf('SWARM_0_4', 'keep')).toBe(4)
    expect(registry.riskOf('SWARM_0_4', 'publish')).toBe(7)
  })

  it('marks the feedCreate of every Swarm code that has feeds for the gate at every call, and its feedUpdate by the reference it points at, and answers no publish in the browser', () => {
    const reference = 'ab'.repeat(32)
    for (const code of ['SWARM_0_2', 'SWARM_0_3', 'SWARM_0_4']) {
      const publish = registry.lookup(code)?.groups['publish'] as GroupSpec
      expect(publish.confirmEachCall?.functions, code).toContain('feedCreate')
      expect(publish.confirmEachCall?.functions, code).toContain('feedUpdate')
      expect(publish.confirmEachCall?.address, code).toBe('reference')
      expect(registry.confirmFor(code, 'feedUpdate', ['site', reference]), code).toMatchObject({ group: 'publish', risk: 7, address: reference })
      expect(registry.isCoreAnswered(code, 'publish'), code).toBe(false)
      expect(registry.isBrowserOnly(code, 'publish'), code).toBe(false)
      expect(registry.confirmFor(code, 'batches', []), `${code} batches`).toBeNull()
      // Every code asks when a feed is made, by no address, so each creation is asked again; the page answers the same functions whatever the code.
      expect(registry.confirmFor(code, 'feedCreate', ['site']), `${code} feedCreate`).toMatchObject({ group: 'publish', risk: 7, address: undefined })
    }
  })

  it('marks no upload of the older codes, which take no content id and publish nothing any more', () => {
    const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    for (const code of ['SWARM_0_2', 'SWARM_0_3']) {
      expect((registry.lookup(code)?.groups['publish'] as GroupSpec).confirmEachCall?.functions, code).toEqual(['feedCreate', 'feedUpdate'])
      expect(registry.confirmFor(code, 'upload', [cid]), code).toBeNull()
    }
  })
})
