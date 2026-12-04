// What `orivon.secrets` does in a private session, which is lent the identity seed of the profile that opened it (../capabilities/secrets.ts):
// it opens, for an integration's principal only, what the principal sealed in that profile, and it seals nothing. Every case below is a way
// the boundary could be crossed: a private copy that seals, a site that opens what an integration sealed, a principal that opens another's
// bytes, a lent seed that reaches `id`, a copy with no grant.

import { describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { integrationPrincipal } from '../policy/principal.js'
import type { Keychain } from '../secrets-contracts.js'

const PROFILE_SEED = Uint8Array.from({ length: 32 }, (_, i) => i)
const SESSION_SEED = Uint8Array.from({ length: 32 }, (_, i) => 100 + i)

const ACCOUNT = integrationPrincipal('https://wallet.example', 'account') ?? ''
const SIBLING = integrationPrincipal('https://wallet.example', 'resolver') ?? ''
const PLAIN = new Uint8Array([3, 1, 4, 1, 5, 9, 2, 6])

/** The keychain of the profile: its seed is kept, so it seals. */
const profileKeychain = (): Keychain => ({ getSeed: async () => PROFILE_SEED, isPersistent: async () => true })
/** The keychain of a private session: its own seed, new each session and never kept. */
const sessionKeychain = (persistent = false): Keychain => ({ getSeed: async () => SESSION_SEED, isPersistent: async () => persistent })

async function granted (principals: readonly string[], deps: Parameters<typeof baseDeps>[0]): Promise<ReturnType<typeof createBroker>> {
  const broker = createBroker(baseDeps(deps))
  for (const principal of principals) {
    broker.registerApp(principal, manifestWith({ secrets: {} }))
    await broker.grant(principal, 'secrets', [])
  }
  return broker
}

/** What the profile sealed for `principal`, the bytes a private session is then asked to open. */
async function sealedInProfile (principal: string): Promise<Uint8Array> {
  const profile = await granted([principal], { keychain: profileKeychain() })
  return await profile.secrets.encrypt(principal, PLAIN)
}

describe('a private session lent the identity of its profile', () => {
  it('opens, for an integration\'s principal, what the principal sealed in the profile', async () => {
    const sealed = await sealedInProfile(ACCOUNT)
    const copy = await granted([ACCOUNT], { keychain: sessionKeychain(), lentSeed: async () => PROFILE_SEED })
    expect(await copy.secrets.decrypt(ACCOUNT, sealed)).toEqual(PLAIN)
  })

  it('seals nothing, whatever its keychain says and the grant it holds: available() is false and encrypt is unavailable', async () => {
    for (const keychain of [sessionKeychain(false), sessionKeychain(true), profileKeychain()]) {
      const copy = await granted([ACCOUNT, APP], { keychain, lentSeed: async () => PROFILE_SEED })
      expect(await copy.secrets.available(ACCOUNT)).toBe(false)
      await expect(copy.secrets.encrypt(ACCOUNT, PLAIN)).rejects.toMatchObject({ code: 'unavailable' })
      expect(await copy.secrets.available(APP)).toBe(false)
      await expect(copy.secrets.encrypt(APP, PLAIN)).rejects.toMatchObject({ code: 'unavailable' })
    }
  })

  it('never asks for the lent seed to seal: encrypt refuses before any seed is read', async () => {
    let asked = 0
    const copy = await granted([ACCOUNT], { keychain: { getSeed: async () => { asked += 1; return SESSION_SEED }, isPersistent: async () => true }, lentSeed: async () => { asked += 1; return PROFILE_SEED } })
    await expect(copy.secrets.encrypt(ACCOUNT, PLAIN)).rejects.toMatchObject({ code: 'unavailable' })
    expect(asked).toBe(0)
  })

  it('opens nothing for a site: the same bytes a site sealed in the profile are invalid in the private session, and its own seal is refused', async () => {
    const sealed = await sealedInProfile(APP)
    const copy = await granted([APP], { keychain: sessionKeychain(), lentSeed: async () => PROFILE_SEED })
    await expect(copy.secrets.decrypt(APP, sealed)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('opens another principal\'s bytes for no one: a sibling declaration of the origin and the offering site are refused them as invalid', async () => {
    const sealed = await sealedInProfile(ACCOUNT)
    const copy = await granted([ACCOUNT, SIBLING, 'https://wallet.example'], { keychain: sessionKeychain(), lentSeed: async () => PROFILE_SEED })
    await expect(copy.secrets.decrypt(SIBLING, sealed)).rejects.toMatchObject({ code: 'invalid' })
    await expect(copy.secrets.decrypt('https://wallet.example', sealed)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('opens nothing when no identity was lent or the lent one cannot be read', async () => {
    const sealed = await sealedInProfile(ACCOUNT)
    const none = await granted([ACCOUNT], { keychain: sessionKeychain(), lentSeed: async () => undefined })
    await expect(none.secrets.decrypt(ACCOUNT, sealed)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('refuses a principal that holds no grant with the words a site is refused with, before any seed is read', async () => {
    let read = 0
    const copy = createBroker(baseDeps({ keychain: sessionKeychain(), lentSeed: async () => { read += 1; return PROFILE_SEED } }))
    copy.registerApp(ACCOUNT, manifestWith({ secrets: {} }))
    copy.registerApp(APP, manifestWith({ secrets: {} }))
    const sealed = await sealedInProfile(ACCOUNT)
    const asPrincipal = await copy.secrets.decrypt(ACCOUNT, sealed).catch((error: unknown) => error as { code: string, message: string })
    const asSite = await copy.secrets.decrypt(APP, sealed).catch((error: unknown) => error as { code: string, message: string })
    expect(asPrincipal).toMatchObject({ code: 'denied' })
    expect(asPrincipal).toEqual(asSite)
    expect(await copy.secrets.available(ACCOUNT)).toBe(false)
    expect(read).toBe(0)
  })

  it('does not hand the lent seed to orivon.id: the session keeps its own identity', async () => {
    const withId = async (lentSeed?: () => Promise<Uint8Array>): Promise<ReturnType<typeof createBroker>> => {
      const broker = createBroker(baseDeps({ keychain: sessionKeychain(), ...(lentSeed === undefined ? {} : { lentSeed }) }))
      broker.registerApp(APP, manifestWith({ id: { curves: ['P-256'] } }))
      await broker.grant(APP, 'id', ['P-256'])
      return broker
    }
    const withLent = await withId(async () => PROFILE_SEED)
    const without = await withId()
    expect(await withLent.id.publicKey(APP, { curve: 'P-256' })).toEqual(await without.id.publicKey(APP, { curve: 'P-256' }))
  })
})

describe('a profile\'s own process, which is lent nothing', () => {
  it('seals and opens under its own seed, as a principal and as a site, and a principal never opens a site\'s bytes', async () => {
    const profile = await granted([ACCOUNT, APP], { keychain: profileKeychain() })
    const sealed = await profile.secrets.encrypt(ACCOUNT, PLAIN)
    expect(await profile.secrets.available(ACCOUNT)).toBe(true)
    expect(await profile.secrets.decrypt(ACCOUNT, sealed)).toEqual(PLAIN)
    await expect(profile.secrets.decrypt(APP, sealed)).rejects.toMatchObject({ code: 'invalid' })
    await expect(profile.secrets.decrypt(ACCOUNT, await profile.secrets.encrypt(APP, PLAIN))).rejects.toMatchObject({ code: 'invalid' })
  })
})
