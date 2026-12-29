// The effects and deadlines of ETHFS_0_1: what the module says of how each function ends. What the node does with them is proven in src/packages/ethfs/integration/tests/node-row.test.ts,
// and the wallet's plan group it stores through in src/standards/tests/official-modules-eth-plan.test.ts.
import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../official/index.js'

const functions = OFFICIAL_MODULES.find((module) => module.code === 'ETHFS_0_1')?.functions ?? {}

describe('ETHFS_0_1 effects', () => {
  it('reads over the network under a deadline', () => {
    for (const name of ['fileExists', 'pointerOf', 'readFile']) {
      expect(functions[name]?.effect, name).toBe('network')
      expect(functions[name]?.deadlineMs, name).toBeGreaterThan(0)
    }
  })

  it('stores through an Account with no deadline of the browser\'s, the person\'s confirmation being what the call waits for', () => {
    for (const name of ['uploadFile', 'uploadFolder']) {
      expect(functions[name]?.effect, name).toBe('account')
      expect(functions[name], name).not.toHaveProperty('deadlineMs')
    }
  })

  it('reads or stops an upload locally, under a short deadline', () => {
    for (const name of ['uploadStatus', 'uploadCancel']) {
      expect(functions[name]?.effect, name).toBe('local')
      expect(functions[name]?.deadlineMs, name).toBeGreaterThan(0)
    }
  })
})
