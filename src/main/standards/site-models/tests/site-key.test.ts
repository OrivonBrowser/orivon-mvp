// The key the browser keeps so that the ids it makes for a site cannot be matched by another site: made once, kept in the credential vault, and the
// same on every read afterwards.
import { describe, expect, it } from 'vitest'
import type { CredentialVault } from '../../../keyring/credential-vault.js'
import { SITE_KEY_ID, createSiteKey } from '../site-key.js'

function memoryVault (keeps = true): CredentialVault & { readonly held: Map<string, string> } {
  const held = new Map<string, string>()
  return {
    held,
    put: async (id, secret) => { if (keeps) held.set(id, secret); return keeps },
    get: async (id) => held.get(id),
    read: async (id) => held.has(id) ? { state: 'ok', secret: held.get(id) ?? '' } : { state: 'none' },
    remove: async (id) => { held.delete(id) },
    has: (id) => held.has(id),
    ids: () => [...held.keys()],
    persistent: async () => keeps
  }
}

describe('the key of the ids a site is offered', () => {
  it('is 32 bytes, made once and kept in the vault under an id no connection has', async () => {
    const vault = memoryVault()
    const key = await createSiteKey(vault).get()
    expect(key).toHaveLength(32)
    expect(vault.held.size).toBe(1)
    expect(SITE_KEY_ID).not.toMatch(/^model-/)
    expect(vault.held.get(SITE_KEY_ID)).toBe(Buffer.from(key).toString('hex'))
  })

  it('is the same after a restart, and for readers that ask at once', async () => {
    const vault = memoryVault()
    const reader = createSiteKey(vault)
    const [first, second] = await Promise.all([reader.get(), reader.get()])
    const later = await createSiteKey(vault).get()
    expect(Buffer.from(later).equals(Buffer.from(first))).toBe(true)
    expect(vault.held.size).toBe(1)
    expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true)
  })

  it('is one key for this run when the vault cannot keep it, made again by the next run', async () => {
    const vault = memoryVault(false)
    const reader = createSiteKey(vault)
    expect(Buffer.from(await reader.get()).equals(Buffer.from(await reader.get()))).toBe(true)
    expect(Buffer.from(await createSiteKey(vault).get()).equals(Buffer.from(await reader.get()))).toBe(false)
  })

  it('is replaced when what the vault holds is not a key', async () => {
    const vault = memoryVault()
    vault.held.set(SITE_KEY_ID, 'not a key')
    const key = await createSiteKey(vault).get()
    expect(key).toHaveLength(32)
    expect(vault.held.get(SITE_KEY_ID)).toBe(Buffer.from(key).toString('hex'))
  })

  it('is asked of the vault again at the next read when the vault failed', async () => {
    const vault = memoryVault()
    let failing = true
    const reader = createSiteKey({ ...vault, get: async (id) => { if (failing) throw new Error('keyring'); return await vault.get(id) } })
    await expect(reader.get()).rejects.toThrow()
    failing = false
    expect(await reader.get()).toHaveLength(32)
  })
})

describe('ending the ids a site was given', () => {
  const same = async (a: Promise<Uint8Array>, b: Uint8Array): Promise<boolean> => Buffer.from(await a).equals(Buffer.from(b))

  it('changes the key of a deleted site alone, and keeps it changed after a restart', async () => {
    const vault = memoryVault()
    const keys = createSiteKey(vault)
    const before = await keys.get('https://a.eth')
    const other = await keys.get('https://b.eth')
    await keys.forget('https://a.eth')
    expect(await same(keys.get('https://a.eth'), before)).toBe(false)
    expect(await same(keys.get('https://b.eth'), other)).toBe(true)
    expect(await same(createSiteKey(vault).get('https://a.eth'), await keys.get('https://a.eth'))).toBe(true)
    expect([...vault.held.values()].join()).not.toContain('a.eth')
  })

  it('changes every site\'s at a clear of site data, but for the apps whose data is kept', async () => {
    const keys = createSiteKey(memoryVault())
    const site = await keys.get('https://a.eth')
    const app = await keys.get('https://app.eth')
    await keys.forgetAll(['https://app.eth'])
    expect(await same(keys.get('https://a.eth'), site)).toBe(false)
    expect(await same(keys.get('https://app.eth'), app)).toBe(true)
  })
})
