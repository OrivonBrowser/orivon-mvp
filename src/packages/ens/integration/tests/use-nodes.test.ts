import { describe, expect, it } from 'vitest'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../../protocols/resolution/offchain-words.js'
import { useNodes } from '../use-nodes.js'
import type { Handle } from '../use-nodes.js'

const proven = (value: unknown, block?: number) => ({ value, proven: true, ...(block !== undefined && { block }) })
const request = (method: string, params: unknown[] = [], ccipRead?: boolean) => ({ method, params, ...(ccipRead !== undefined && { ccipRead }) }) as never

describe('the nodes the person ordered, as one entry of a resolution', () => {
  it('is one entry that follows an offchain lookup record by record, and says it proves only what its reads proved', async () => {
    const { selection, tally } = useNodes({ getBlock: async () => await Promise.resolve(proven({ number: 21 })) } as Handle)
    const entries = selection({ host: "a.eth" })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: 'use', followsOffchain: 'each-record' })
    expect(tally.proven).toBe(false)
    expect(await entries[0]?.provider.request(request('eth_getBlockByNumber', ['latest']))).toEqual({ number: '0x15' })
    expect(tally.proven).toBe(true)
    expect(entries[0]?.proven).toBe(true)
  })

  it('is no longer proven once one read came back unproven, whatever the rest said', async () => {
    let reply: unknown = proven({ data: new Uint8Array([1]) })
    const { selection, tally } = useNodes({ call: async () => await Promise.resolve(reply) } as Handle)
    const [entry] = selection({ host: "a.eth" })
    await entry?.provider.request(request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x01' }, 'latest']))
    reply = { value: { data: new Uint8Array([2]) }, proven: false }
    await entry?.provider.request(request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x02' }, 'latest']))
    expect(tally.proven).toBe(false)
  })

  it('turns a revert into what a JSON-RPC server answers, and asks the node to follow only when the resolution asked to', async () => {
    const seen: unknown[] = []
    const { selection } = useNodes({ call: async (...args: unknown[]) => { seen.push(args[2]); return await Promise.resolve(proven({ revert: new Uint8Array([0xde, 0xad]) })) } } as Handle)
    const [entry] = selection({ host: "a.eth" })
    await expect(entry?.provider.request(request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x01' }, 'latest'], false))).rejects.toMatchObject({ code: 3, data: '0xdead' })
    await expect(entry?.provider.request(request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x01' }, 'latest'], true))).rejects.toMatchObject({ code: 3 })
    expect(seen).toEqual([{ ccipRead: false }, { ccipRead: true }])
  })

  it('says an offchain lookup was not followed when a call that asked to follow was answered with the lookup itself', async () => {
    const { selection } = useNodes({ call: async () => await Promise.resolve(proven({ offchainLookup: new Uint8Array([1]) })) } as Handle)
    const [entry] = selection({ host: "a.eth" })
    await expect(entry?.provider.request(request('eth_call', [{ to: '0x' + '11'.repeat(20), data: '0x01' }, 'latest'], true))).rejects.toThrow(OFFCHAIN_NOT_FOLLOWED)
  })

  it('refuses a reply with no word on its proof, a method it does not read, and a function the handle lacks', async () => {
    const { selection } = useNodes({ getBlock: async () => await Promise.resolve({ value: { number: 1 } }) } as Handle)
    const [entry] = selection({ host: "a.eth" })
    await expect(entry?.provider.request(request('eth_getBlockByNumber', ['latest']))).rejects.toThrow(/cannot use/)
    await expect(entry?.provider.request(request('eth_getBalance'))).rejects.toThrow(/eth_getBalance/)
    await expect(entry?.provider.request(request('eth_call', [{ to: '0x' + '11'.repeat(20) }, 'latest']))).rejects.toThrow(/do not answer call/)
  })
})
