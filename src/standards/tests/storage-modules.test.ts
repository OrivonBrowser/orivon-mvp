import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../official/index.js'
import { STORAGE_MODULE_CODES, isStorageModule } from '../storage-modules.js'

const OFFICIAL_CODES = OFFICIAL_MODULES.map((module) => module.code)

describe('the modules that reach a store of files', () => {
  it('are named by the data beside the official modules, each once, and each is an official module that exists', () => {
    expect(new Set(STORAGE_MODULE_CODES).size).toBe(STORAGE_MODULE_CODES.length)
    for (const code of STORAGE_MODULE_CODES) expect(OFFICIAL_CODES, code).toContain(code)
  })

  it('name every version of the two content stores and the on-chain file store, the newest of each included', () => {
    expect([...STORAGE_MODULE_CODES].sort()).toEqual(['ETHFS_0_1', 'IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3', 'SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3', 'SWARM_0_4'])
    for (const code of STORAGE_MODULE_CODES) expect(isStorageModule(code), code).toBe(true)
  })

  it('keep nothing for a code the data does not name: any other official module, a profile of one, a code no module defines and a spelling that is not a code', () => {
    for (const code of OFFICIAL_CODES.filter((each) => !STORAGE_MODULE_CODES.includes(each))) expect(isStorageModule(code), code).toBe(false)
    for (const code of ['IPFS_0_4', 'SWARM_0_5', 'IPFS_0_3_READONLY', 'ipfs_0_3', 'NOT_A_CODE_0_1', '']) expect(isStorageModule(code), code).toBe(false)
  })

  it('leave no official module of the two content stores or the on-chain file store off the list, so a version added later is named by the data before it ships', () => {
    const stores = OFFICIAL_CODES.filter((code) => /^(IPFS|SWARM|ETHFS)_\d+_\d+$/.test(code))
    expect(stores).toContain('SWARM_0_4')
    for (const code of stores) expect(STORAGE_MODULE_CODES, code).toContain(code)
  })
})
