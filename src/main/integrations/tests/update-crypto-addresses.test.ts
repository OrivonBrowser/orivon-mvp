// An update of the Crypto that answers a coin: the new files are held to the address every connected site has before anything is written, so no site reads another one after it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import { addressRowsOf } from '../../../standards/coins/address-rows.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { HeldAddresses } from '../../wallet/crypto-address-check.js'
import { recordedHosting } from './check-hosting-rig.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const made of rigs.splice(0)) made.dispose()
})

const coin = { type: 'crypto', id: 'coin', name: 'Coin', codes: ['NOSTR_0_1'], entry: 'crypto.html' } as Integration
const SITE = { site: 'shop.example', publicKey: new Uint8Array(32).fill(7), path: 'm/44\'/1237\'/7\'/0/0', address: 'npub1shop' }

/** The Crypto installed and answering its coin, then its site serving other files whose copy spells the address of `SITE` as `spelled`; `held` is what the wallet says of the connected sites. */
async function updating (spelled: string | null, held: HeldAddresses) {
  const files = (words: string) => ({ 'crypto.html': `<!doctype html><title>${words}</title>` })
  const made = createRig({ site: { integrations: [coin], files: files('one') } })
  rigs.push(made)
  const rows = addressRowsOf('NOSTR_0_1')
  const nodes = recordedHosting((): ConformanceInvoke => async (fn, args) => {
    if (fn !== 'addressFromKey') throw Object.assign(new Error(fn), { code: 'invalid' })
    return rows.find((row) => row.publicKey.join() === (args[1] as Uint8Array).join())?.address ?? spelled
  })
  const addressesHeld = vi.fn(async () => held)
  Object.assign(made.deps, { onePath: true })
  const up = updatesRig(made, { nodes, extras: { addressesHeld } })
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  const row = made.integrations.entries().find((entry) => !entry.builtIn)
  expect(made.integrations.change((entries) => setState(entries, { id: row?.id as string, key: row?.key as string }, 'on', { enforced: true })).ok).toBe(true)
  const first = await made.bundles.pinnedHash(ORIGIN)
  made.serve({ version: '2.0.0', integrations: [coin], files: files('two') })
  const outcome = await up.updates.reload(ORIGIN)
  return { outcome, first, after: await made.bundles.pinnedHash(ORIGIN), version: made.integrations.grants.list()[0]?.version, addressesHeld, up }
}

describe('an update of the Crypto that answers a coin', () => {
  it('moves when the new copy spells the address of every connected site as the one in place does', async () => {
    const { outcome, first, after, addressesHeld, up } = await updating('npub1shop', { addresses: [SITE] })
    expect(outcome).toMatchObject({ outcome: 'updated' })
    expect(after).not.toBe(first)
    // The addresses are asked of the copy in place while it still runs.
    expect(addressesHeld).toHaveBeenCalledWith(expect.objectContaining({ type: 'crypto', key: 'NOSTR_0_1' }))
    expect(addressesHeld.mock.invocationCallOrder[0]).toBeLessThan(Math.min(...up.sleep.mock.invocationCallOrder))
  })

  it.each([
    ['spells one differently', 'npub1elsewhere', { addresses: [SITE] }],
    ['spells nothing for one', null, { addresses: [SITE] }],
    ['cannot be compared for one now', 'npub1shop', { addresses: [], unchecked: ['shop.example'] }]
  ] as const)('changes nothing and names the site when it %s', async (_name, spelled, held) => {
    const { outcome, first, after, version } = await updating(spelled, held)
    expect(outcome).toEqual({ outcome: 'refused', words: [expect.stringContaining('shop.example')], refusals: expect.any(Array) })
    expect(after).toBe(first)
    expect(version).toBe('1.0.0')
  })
})
