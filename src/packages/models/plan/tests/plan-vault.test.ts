import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlanVault } from '../plan-vault.js'
import { fakeSecrets, mapStorage, vaultOver } from './plan-support.js'

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('where the plan\'s records are kept', () => {
  it('seals a record before it is stored, and a later run opens it', async () => {
    const storage = mapStorage()
    expect(await vaultOver(storage).put('model-1', 'refresh-token')).toBe(true)
    expect([...storage.kept.values()].join()).not.toContain('refresh-token')
    expect(Buffer.from(storage.kept.get('model-1') ?? '', 'base64url').toString()).not.toContain('refresh-token')
    expect(await vaultOver(storage).get('model-1')).toBe('refresh-token')
  })

  it('writes nothing where nothing can be sealed, and keeps the record for this run', async () => {
    const storage = mapStorage()
    const vault = createPlanVault(fakeSecrets({ available: false }), storage)
    expect(await vault.put('model-1', 'refresh-token')).toBe(true)
    expect(storage.kept.size).toBe(0)
    expect(await vault.get('model-1')).toBe('refresh-token')
    expect(await vaultOver(storage).get('model-1')).toBeUndefined()
  })

  it('says a record was not kept when it cannot be sealed, and has none for one it cannot open', async () => {
    const storage = mapStorage()
    const broken = createPlanVault({ ...fakeSecrets(), encrypt: async () => { throw new Error('denied') }, decrypt: async () => { throw new Error('invalid') } }, storage)
    expect(await broken.put('model-1', 'refresh-token')).toBe(false)
    expect(storage.kept.size).toBe(0)
    storage.kept.set('model-1', 'AAAA')
    expect(await broken.get('model-1')).toBeUndefined()
  })

  it('forgets a record in memory and in storage', async () => {
    const storage = mapStorage()
    const vault = vaultOver(storage)
    await vault.put('model-1', 'refresh-token')
    await vault.remove('model-1')
    expect(await vault.get('model-1')).toBeUndefined()
    expect(storage.kept.size).toBe(0)
  })
})
