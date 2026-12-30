// The resolver on replies recorded from Polygon, Base, Sonic, Solana and Ethereum (`replies.json`).
import { describe, expect, it } from 'vitest'
import { READERS, recordsCall } from '../evm.js'
import { createUnstoppableNames } from '../resolver.js'
import { SERVERS } from '../servers.js'
import type { RpcFetch } from '../servers.js'
import { chains, fakeCall, fakeServers } from './fake-servers.js'
import recorded from './replies.json' with { type: 'json' }

const namesOver = (fetch: RpcFetch): ReturnType<typeof createUnstoppableNames> => createUnstoppableNames({ refusal: (reason) => Object.assign(new Error(reason), { kind: 'refusal' }), unavailable: (words) => Object.assign(new Error(words), { kind: 'unavailable' }), fetch })
const kindOf = async (promise: Promise<unknown>): Promise<unknown> => await promise.then(() => 'answered', (error: { kind?: string }) => error.kind)
const PROVENANCE = { by: 'Unstoppable Domains', proven: false }

describe('the call of a lookup', () => {
  it('is the one that was recorded', () => {
    for (const each of recorded.evm) expect(recordsCall(each.name), each.name).toBe(each.data)
  })
})

describe('a name', () => {
  it.each([
    ['brad.crypto', 'polygon', 'ipfs://bafybeicp7gd7s4oljtcesmd7e6vypunw26mv3f5ass5ud7b6jrfebc4ux4'],
    ['pudgy.wallet', 'polygon', 'ipfs://bafybeigdqgzzijomckcnzxngdtull4faauzq4634seo4cs2evqavcmjp6i'],
    ['esprinet.sonic', 'sonic', 'ipfs://bafybeigzml2qlfbosil6whlrgvcnq3rnarobkng3powldhaljng6katum4'],
    ['dogofbitcoin.wif', 'solana', 'ipfs://bafybeibiohipkco6uk47vu2c4mpastkowiyhdfnj7j7pswew24uot2t5da']
  ] as const)('%s is read on %s from two servers, never proven', async (name, chain, value) => {
    const servers = fakeServers()
    const call = fakeCall()
    await expect(namesOver(servers.fetch).resolve(call.context, name)).resolves.toMatchObject({ ownerDefault: { value }, records: [], provenance: PROVENANCE })
    expect(servers.asked.map((each) => each.host)).toEqual(SERVERS[chain].slice(0, 2))
    if (chain !== 'solana') expect(servers.asked[0]?.params).toMatchObject([{ to: READERS[chain] }, 'latest'])
    expect(call.ethereum).toEqual([])
  })

  it('that names no content and forwards to a web page lists that address', async () => {
    await expect(namesOver(fakeServers().fetch).resolve(fakeCall().context, 'piratez.nft')).resolves.toEqual({ ownerDefault: null, records: [{ type: 'https', value: 'https://ud.me/piratez.nft' }], provenance: PROVENANCE })
  })

  it('that stayed on Ethereum is read there, through the person\'s nodes, and is not proven either', async () => {
    const call = fakeCall()
    await expect(namesOver(fakeServers().fetch).resolve(call.context, 'udtestdev-ipfs.crypto')).resolves.toEqual({ ownerDefault: { type: 'ipfs', value: 'ipfs://bafybeidhkvaeyxejmszidefmsdrss4txf4glv7bjmuwf2iixfpa7mc73g4' }, records: [], provenance: PROVENANCE })
    expect(call.ethereum).toHaveLength(1)
    expect(call.said).toEqual(['Asking two Polygon servers about udtestdev-ipfs.crypto', 'Looking for udtestdev-ipfs.crypto on Ethereum'])
  })

  it('nobody holds has no record, and only one Polygon does not hold is looked for on Ethereum', async () => {
    for (const [name, reads] of [['nobody-holds-this-7f3a91.crypto', 1], ['nobody-holds-this-7f3a91.bald', 0], ['nobody-holds-this-7f3a91.pengu', 0]] as const) {
      const call = fakeCall()
      await expect(namesOver(fakeServers().fetch).resolve(call.context, name), name).resolves.toEqual({ ownerDefault: null, records: [], provenance: PROVENANCE })
      expect(call.ethereum, name).toHaveLength(reads)
    }
  })

  it('on Polygon opens with no Ethereum node set, and one that is not there is not said to be nobody\'s', async () => {
    const names = namesOver(fakeServers().fetch)
    await expect(names.resolve(fakeCall({ none: true }).context, 'brad.crypto')).resolves.toMatchObject({ ownerDefault: { type: 'ipfs' } })
    await expect(names.resolve(fakeCall({ none: true }).context, 'udtestdev-ipfs.crypto')).rejects.toMatchObject({ kind: 'unavailable', message: expect.stringMatching(/not on Polygon, and there is no Ethereum node/) })
  })

  it('that names only a server says why it does not open', async () => {
    const reply = recorded.evm.find((each) => each.chain === 'ethereum' && each.name === 'udtestdev-dns-a-record.crypto')?.reply
    await expect(namesOver(fakeServers({}, () => reply).fetch).resolve(fakeCall().context, 'udtestdev-dns-a-record.crypto')).rejects.toThrow(/names only the address of a web server/)
  })
})

describe('a lookup that cannot be made', () => {
  it('is unavailable, never a name with no record', async () => {
    const [first, second] = SERVERS.polygon as readonly [string, string]
    const down = (): never => { throw new Error('down') }
    const vacant = recorded.evm.find((each) => each.chain === 'polygon' && each.name.startsWith('nobody'))?.reply
    const other = { [first]: () => vacant, [second]: chains() }
    expect(await kindOf(namesOver(fakeServers({}, down).fetch).resolve(fakeCall().context, 'brad.crypto'))).toBe('unavailable')
    expect(await kindOf(namesOver(fakeServers(other, down).fetch).resolve(fakeCall().context, 'brad.crypto')), 'one server says the name is nobody\'s').toBe('unavailable')
    expect(await kindOf(namesOver(fakeServers({}, () => '0x1234').fetch).resolve(fakeCall().context, 'brad.crypto'))).toBe('unavailable')
    expect(await kindOf(namesOver(fakeServers().fetch).resolve(fakeCall({ fail: true }).context, 'udtestdev-ipfs.crypto')), 'Ethereum does not answer').toBe('unavailable')
    expect(await kindOf(namesOver(fakeServers().fetch).resolve(fakeCall({ signal: AbortSignal.abort() }).context, 'brad.crypto'))).toBe('unavailable')
  })

  it('is refused before any request for what is no name of Unstoppable Domains', async () => {
    for (const host of ['brad.com', 'vitalik.eth', 'crypto', '.crypto', 'a..crypto', 'Brad.crypto', 'xn--ls8h.crypto', 'brad.888', 42]) {
      const servers = fakeServers()
      expect(await kindOf(namesOver(servers.fetch).resolve(fakeCall().context, host)), String(host)).toBe('refusal')
      expect(servers.asked).toEqual([])
    }
  })
})
