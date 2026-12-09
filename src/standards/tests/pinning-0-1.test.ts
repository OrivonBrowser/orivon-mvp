import { describe, expect, it } from 'vitest'
import { createOfficialRegistry } from '../official/index.js'

const registry = createOfficialRegistry()

describe('PINNING_0_1', () => {
  const check = (fn: string, args: unknown[]) => registry.checkCall('PINNING_0_1', fn, args).ok
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('is asked by the browser alone for what it reads and keeps, and a page may ask only to set the connection up', () => {
    expect(registry.isBrowserOnly('PINNING_0_1')).toBe(false)
    expect(registry.isBrowserOnly('PINNING_0_1', 'read')).toBe(true)
    expect(registry.isBrowserOnly('PINNING_0_1', 'keep')).toBe(true)
    expect(registry.isBrowserOnly('PINNING_0_1', 'setup')).toBe(false)
    expect(registry.isCoreAnswered('PINNING_0_1')).toBe(false)
  })

  it('has three groups, and the setup is a write at a risk that says it changes where published folders are kept', () => {
    expect([...registry.groupsFor('PINNING_0_1')].sort()).toEqual(['keep', 'read', 'setup'])
    expect([...registry.functionsFor('PINNING_0_1', ['setup'])].sort()).toEqual(['connect', 'forget', 'view'])
    expect(registry.riskOf('PINNING_0_1', 'read')).toBe(2)
    expect(registry.riskOf('PINNING_0_1', 'setup')).toBeGreaterThanOrEqual(7)
  })

  it('checks what each function is asked and answers', () => {
    expect(check('keep', [CID, ['/ip4/93.184.216.34/tcp/4821']])).toBe(true)
    expect(check('keep', [CID])).toBe(false)
    expect(check('release', [[CID]])).toBe(true)
    expect(check('release', [CID])).toBe(false)
    expect(check('states', [[CID]])).toBe(true)
    expect(check('connect', [{ url: 'https://pins.example/psa', gateway: '', token: 'tk_live_8f3a91c2d7e04b65a1f0' }])).toBe(true)
    expect(check('connect', [{ url: 'https://pins.example/psa' }])).toBe(false)
    expect(registry.checkResult('PINNING_0_1', 'keep', 'asked').ok).toBe(true)
    expect(registry.checkResult('PINNING_0_1', 'keep', 'a word of the service').ok).toBe(false)
    expect(registry.checkResult('PINNING_0_1', 'release', 'kept-for-another').ok).toBe(false)
    expect(registry.checkResult('PINNING_0_1', 'name', null).ok).toBe(true)
    expect(registry.checkResult('PINNING_0_1', 'states', [{ cid: CID, state: 'pinned' }, { cid: CID, state: 'failed', reason: 'no funds' }]).ok).toBe(true)
    expect(registry.checkResult('PINNING_0_1', 'states', [{ cid: CID, state: 'held' }]).ok).toBe(false)
  })

  it('has no field of an answer that could carry the token', () => {
    const answer = { ok: true, outcome: 'kept', view: { set: true, host: 'pins.example', persistent: true } }
    expect(registry.checkResult('PINNING_0_1', 'connect', answer).ok).toBe(true)
    expect(registry.checkResult('PINNING_0_1', 'connect', { ...answer, token: 'tk' }).ok).toBe(false)
    expect(registry.checkResult('PINNING_0_1', 'view', { set: true, host: 'pins.example', persistent: true, token: 'tk' }).ok).toBe(false)
  })
})
