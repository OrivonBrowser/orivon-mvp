// What a route instance shares with its declaration's own host. Page storage is not shared: each route has a session of its own. What core keys by the principal and not by the
// partition would be shared, and the one door of the host that does so is `secrets`: its key is derived from the principal. It holds no state, so it carries no choice to an
// instance (the ciphertext is kept in the page's storage), but a key shared by every route would link them, so an instance seals and opens under its route's own key.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createControlLimiter } from '../../../broker/transport/control-limiter.js'
import { createSecretsCapability } from '../../../broker/capabilities/secrets.js'
import type { Broker, CreateBrokerOptions } from '../../../broker/broker-contracts.js'
import type { GrantLedger } from '../../../broker/grants/grant-ledger.js'
import { sealSecret } from '../../../broker/policy/secret-seal.js'
import { hostPartition } from '../host-partition.js'
import type { AcquireResult, HostPool, HostSpec } from '../host-pool.js'
import { createRouteInstances } from '../route-instances.js'
import { secretsDoor } from '../secrets-bridge.js'

const ORIGIN = 'https://offer.example'
const NODE = integrationPrincipal(ORIGIN, 'node')!
const SEED = Uint8Array.from({ length: 32 }, (_, at) => at + 1)

const own: HostSpec = { principal: NODE, origin: ORIGIN, declarationId: 'node', kind: 'installed', allowedInPrivate: true, background: false, egress: true, tunnel: false, entryUrl: `${ORIGIN}/node.html`, source: { storage: undefined as never, bundleHash: 'h' } }

/** The broker's own secrets, over a keychain that holds `SEED` and a ledger that grants every principal `secrets`. */
function capability (): Broker['secrets'] {
  const deps = { keychain: { getSeed: async () => SEED, isPersistent: async () => true } } as unknown as CreateBrokerOptions
  const ledger = { currentGrant: () => ({}) } as unknown as GrantLedger
  return createSecretsCapability({ deps, ledger, canonical: (origin) => origin })
}

async function startedInstance (): Promise<HostSpec> {
  const resolved: Array<HostSpec | null> = []
  const pool: Pick<HostPool, 'acquire' | 'sleep' | 'sleepRoutes' | 'touch'> = {
    acquire: async (_principal, resolve) => { resolved.push(resolve()); return { ok: true, adapter: {} as never } satisfies AcquireResult },
    sleep: async () => {},
    sleepRoutes: async () => {},
    touch: () => {}
  }
  await createRouteInstances({ pool, specOf: () => own }).start(NODE, 'socks5')
  const spec = resolved[0]
  if (spec === null || spec === undefined) throw new Error('no instance was started')
  return spec
}

describe('what an instance on a tunnel\'s route shares with its declaration\'s own host', () => {
  it('has a session of its own, so no page storage is shared', async () => {
    const instance = await startedInstance()
    expect(instance.route).toBe('socks5')
    expect(hostPartition(ORIGIN, 'node', instance.route)).not.toBe(hostPartition(ORIGIN, 'node'))
  })

  it('is the same principal, which is what the secrets door answers for, with the route the instance runs on', async () => {
    const instance = await startedInstance()
    const asked: Array<[string, string | undefined]> = []
    const broker = { secrets: { available: async () => true, encrypt: async (origin: string, _plaintext: Uint8Array, route?: string) => { asked.push([origin, route]); return new Uint8Array() }, decrypt: async () => new Uint8Array() } }
    for (const spec of [own, instance]) {
      const door = secretsDoor(spec.principal, () => broker, createControlLimiter(() => 0), () => true, spec.route)
      await door('secrets.encrypt', { plaintext: new Uint8Array([1]) })
    }
    expect(asked).toEqual([[NODE, undefined], [NODE, 'socks5']])
  })

  it('keeps a key for each route: what the own host sealed opens in no instance, nor one route\'s in another\'s, and the own host\'s key is the one it always was', async () => {
    const secrets = capability()
    const sealedByOwn = await secrets.encrypt(NODE, new Uint8Array([4, 5, 6]))
    const sealedBySocks = await secrets.encrypt(NODE, new Uint8Array([7, 8]), 'socks5')
    expect(await secrets.decrypt(NODE, sealedByOwn)).toEqual(new Uint8Array([4, 5, 6]))
    expect(await secrets.decrypt(NODE, sealedBySocks, 'socks5')).toEqual(new Uint8Array([7, 8]))
    await expect(secrets.decrypt(NODE, sealedByOwn, 'socks5')).rejects.toMatchObject({ code: 'invalid' })
    await expect(secrets.decrypt(NODE, sealedBySocks)).rejects.toMatchObject({ code: 'invalid' })
    await expect(secrets.decrypt(NODE, sealedBySocks, 'nym')).rejects.toMatchObject({ code: 'invalid' })
    await expect(secrets.decrypt(integrationPrincipal(ORIGIN, 'other')!, sealedByOwn)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('opens what a sealing made before routes had keys of their own, for the own host: its key did not change', async () => {
    const before = await sealSecret(SEED, NODE, new Uint8Array([1, 2, 3]))
    expect(await capability().decrypt(NODE, before)).toEqual(new Uint8Array([1, 2, 3]))
  })
})
