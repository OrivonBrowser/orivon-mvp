// A caller of `Sites.get` that stops waiting (the shell cancelled the read) lets go of the mount it waited for: the mount ends when its last caller has stopped, and not before.
import { describe, expect, it, vi } from 'vitest'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { MAX_MOUNTS_PER_PRINCIPAL } from '../sites.js'
import { DEFAULT_WITH_IPFS } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } }
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

describe('Sites, when a caller stops waiting for a mount', () => {
  const PRINCIPAL = 'code:app.example'

  /** A name starting `dead` is never answered until the mount is ended: `ended` counts the mounts ended, `started` the ones begun. */
  function world () {
    const state = { started: 0, ended: 0 }
    const resolver: NameResolver = {
      id: 'stub',
      namespaces: ['.eth'],
      resolve: async (name, signal) => {
        state.started++
        if (name.startsWith('dead')) {
          await new Promise<never>((_resolve, reject) => {
            signal?.addEventListener('abort', () => { state.ended++; reject(signal.reason) }, { once: true })
          })
        }
        return [record]
      }
    }
    const gatherer: DataGatherer = { id: 'stub', supports: () => true, mount: async () => site }
    const r = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })])
    return { sites: sitesOf(r, Date.now, 5_000, () => {}, () => false, () => false, DEFAULT_WITH_IPFS, MAX_MOUNTS_PER_PRINCIPAL), state }
  }
  const asked = async (promise: Promise<unknown>): Promise<unknown> => await promise.catch((error: unknown) => error)

  it('ends the mount when its only caller stops, with the caller\'s reason, and the next ask makes it anew', async () => {
    const { sites, state } = world()
    const shell = new AbortController()
    const waiting = asked(sites.get('dead.eth', PRINCIPAL, false, false, undefined, undefined, undefined, shell.signal))
    await vi.waitFor(() => { expect(state.started).toBe(1) })
    const reason = new Error('the shell cancelled')
    shell.abort(reason)
    expect(await waiting).toBe(reason)
    await vi.waitFor(() => { expect(state.ended).toBe(1) })
    // Not a failure to be remembered: the same name asked again starts a mount of its own at once.
    const again = asked(sites.get('dead.eth', PRINCIPAL))
    await vi.waitFor(() => { expect(state.started).toBe(2) })
    sites.clear()
    void again
  })

  it('keeps a mount that another caller still waits for, and ends it when that caller stops too', async () => {
    const { sites, state } = world()
    const first = new AbortController()
    const second = new AbortController()
    const one = asked(sites.get('dead.eth', PRINCIPAL, false, false, undefined, undefined, undefined, first.signal))
    const two = asked(sites.get('dead.eth', PRINCIPAL, false, false, undefined, undefined, undefined, second.signal))
    await vi.waitFor(() => { expect(state.started).toBe(1) })
    first.abort(new Error('first stopped'))
    expect(await one).toMatchObject({ message: 'first stopped' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.ended).toBe(0)
    second.abort(new Error('second stopped'))
    expect(await two).toMatchObject({ message: 'second stopped' })
    await vi.waitFor(() => { expect(state.ended).toBe(1) })
    expect(state.started).toBe(1)
  })

  it('never ends a mount a caller with no signal waits for', async () => {
    const { sites, state } = world()
    const shell = new AbortController()
    const stays = asked(sites.get('dead.eth', PRINCIPAL))
    const leaves = asked(sites.get('dead.eth', PRINCIPAL, false, false, undefined, undefined, undefined, shell.signal))
    await vi.waitFor(() => { expect(state.started).toBe(1) })
    shell.abort(new Error('stopped'))
    expect(await leaves).toMatchObject({ message: 'stopped' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(state.ended).toBe(0)
    sites.clear()
    void stays
  })

  it('ends a mount kept in no partition when its caller stops, and refuses a caller that had stopped before it began', async () => {
    const { sites, state } = world()
    const shell = new AbortController()
    const waiting = asked(sites.get('dead.eth', undefined, false, false, undefined, undefined, undefined, shell.signal))
    await vi.waitFor(() => { expect(state.started).toBe(1) })
    shell.abort(new Error('stopped'))
    await asked(waiting)
    await vi.waitFor(() => { expect(state.ended).toBe(1) })
    const gone = new AbortController()
    gone.abort(new Error('already stopped'))
    expect(await asked(sites.get('dead.eth', PRINCIPAL, false, false, undefined, undefined, undefined, gone.signal))).toMatchObject({ message: 'already stopped' })
    expect(state.started).toBe(1)
  })
})
