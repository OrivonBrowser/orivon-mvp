import { describe, expect, it } from 'vitest'
import { MAIN, OTHER, autoContract, bytesAnswer, manualContract, reasonRevert, resourceContract, text, withMode } from '../../client/tests/synthetic.test-helpers.js'
import { MAX_MOUNTS, createWeb3Row } from '../row.js'
import { contextOver, fakeEthereum } from './fake-ethereum.js'
import type { FakeEthereumOptions } from './fake-ethereum.js'

interface MountOk { mountId: string, identity: string, problem: null, detail: null }
interface MountFailed { mountId: null, identity: null, problem: string, detail: string }
interface Read { status: number, headers: { name: string, value: string }[], size: number | null, bytes: Uint8Array, end: boolean }

function rig (options: FakeEthereumOptions = {}, ids: () => string = (() => { let next = 0; return () => `m${String(++next)}` })()) {
  const ethereum = fakeEthereum({ block: 4242, ...options })
  const row = createWeb3Row({ newMountId: ids })
  const context = contextOver(ethereum)
  const mount = async (name: string): Promise<MountOk | MountFailed> => await row.mount(context, 'web3', name, 'partition') as MountOk | MountFailed
  const read = async (mountId: string, path = '/', query = '', offset = 0, length = 1024): Promise<Read> => await row.read(context, mountId, path, query, offset, length) as Read
  return { ethereum, row, context, mount, read }
}

async function mounted (name: string, options: FakeEthereumOptions) {
  const made = rig(options)
  const result = await made.mount(name)
  if (result.problem !== null) throw new Error(`mount of ${name}: ${result.problem} ${result.detail}`)
  return { ...made, id: result.mountId, identity: result.identity }
}

describe('canonical', () => {
  it('spells an address and a name one way', async () => {
    const { row, context } = rig()
    expect(await row.canonical(context, 'web3', 'VITALIK.eth:1')).toEqual({ name: 'vitalik.eth', refusal: null })
    expect(await row.canonical(context, 'web3', MAIN.toUpperCase().replace('0X', '0x'))).toEqual({ name: MAIN, refusal: null })
  })

  it('refuses what cannot be a host with words, asking Ethereum nothing', async () => {
    const { row, context, ethereum } = rig()
    const refused = await row.canonical(context, 'web3', 'localhost') as { name: null, refusal: string }
    expect(refused.name).toBeNull()
    expect(refused.refusal.length).toBeGreaterThan(10)
    expect(ethereum.codes).toEqual([])
  })

  it('refuses the record of a name that is on another chain than the one this build verifies, only when the call serves a row, and a typed address is judged by the client alone', async () => {
    const { row, context } = rig()
    const served = { ...context, row: { id: 'https://reader.example#reader@web3', own: 'web3' } }
    const refused = await row.canonical(served, 'web3', `${MAIN}:es-m`) as { name: null, refusal: string }
    expect(refused.name).toBeNull()
    expect(refused.refusal).toBe('this build verifies contracts on one chain only, and the record names one on es-m')
    expect(refused.refusal.length).toBeLessThanOrEqual(140)
    expect(await row.canonical(served, 'web3', `${MAIN}:eth`)).toEqual({ name: MAIN, refusal: null })
    expect(await row.canonical(context, 'web3', `${MAIN}:es-m`)).not.toMatchObject({ refusal: refused.refusal })
  })

  it('answers invalid for a scheme it does not serve', async () => {
    const { row, context } = rig()
    await expect(row.canonical(context, 'ipfs', 'x.eth')).rejects.toMatchObject({ code: 'invalid' })
    await expect(row.mount(context, 'ipfs', MAIN, 'p')).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('mount', () => {
  it('fixes the block the node calls safe and names the contract and block as its identity', async () => {
    const made = rig({ contracts: { [MAIN]: manualContract({ '/': 'hi' }) }, safe: 4000 })
    const result = await made.mount(MAIN) as MountOk
    expect(result).toEqual({ mountId: 'm1', identity: `eip155:1:${MAIN}@4000`, problem: null, detail: null })
    expect(made.context.lines).toEqual(['Asking your Ethereum nodes for the newest block'])
  })

  it('takes the latest block when the node has no safe one', async () => {
    for (const safe of [undefined, null]) {
      const made = rig({ contracts: { [MAIN]: manualContract({}) }, ...(safe === undefined ? {} : { safe }) })
      expect(((await made.mount(MAIN)) as MountOk).identity).toBe(`eip155:1:${MAIN}@4242`)
    }
  })

  it('reads Ethereum only through ETH_NET_0_1_READONLY, and never asks for an offchain lookup to be followed', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: manualContract({ '/': 'hi' }) } })
    await made.read(made.id)
    expect([...new Set(made.ethereum.codes)]).toEqual(['ETH_NET_0_1_READONLY'])
    const calls = made.ethereum.seen.filter((entry) => entry.fn === 'call')
    expect(calls.length).toBeGreaterThan(1)
    expect(calls.every((entry) => JSON.stringify(entry.args[2]) === '{"ccipRead":false}')).toBe(true)
  })

  it('answers a problem, with words, for an address that holds no contract', async () => {
    const result = await rig({}).mount(OTHER) as MountFailed
    expect(result).toMatchObject({ mountId: null, identity: null, problem: 'not-found', detail: 'No contract lives at this address on Ethereum.' })
  })

  it('refuses a host that is not an address or a name, and a chain that is not Ethereum, before any read', async () => {
    const made = rig()
    expect(await made.mount('localhost')).toMatchObject({ mountId: null, problem: 'refused' })
    expect(await made.mount(`${MAIN}:10`)).toMatchObject({ mountId: null, problem: 'unsupported' })
    expect(made.ethereum.codes).toEqual([])
  })

  it('answers unavailable when the person has no Ethereum node, and when the node does not answer in time', async () => {
    const none = await rig({ noNode: true }).mount(MAIN) as MountFailed
    expect(none).toMatchObject({ problem: 'unavailable', detail: 'Ethereum could not be asked just now.' })
    const made = rig({ contracts: { [MAIN]: manualContract({}) } })
    const slow = { ...made.context, use: async () => await Promise.reject(Object.assign(new Error('late'), { code: 'timeout' })) }
    expect(await made.row.mount(slow as unknown as typeof made.context, 'web3', MAIN, 'p')).toMatchObject({ problem: 'unavailable' })
  })

  it('stops when the call is abandoned', async () => {
    const controller = new AbortController()
    const ethereum = fakeEthereum({ contracts: { [MAIN]: manualContract({}) } })
    const row = createWeb3Row()
    controller.abort()
    expect(await row.mount(contextOver(ethereum, controller.signal), 'web3', MAIN, 'p')).toMatchObject({ problem: 'unavailable', detail: 'The read was cancelled.' })
  })

  it('mints an id for each mount and forgets the oldest past its bound', async () => {
    const made = rig({ contracts: { [MAIN]: manualContract({ '/': 'hi' }) } })
    const row = createWeb3Row({ newMountId: (() => { let next = 0; return () => `id${String(++next)}` })(), maxMounts: 2 })
    const first = await row.mount(made.context, 'web3', MAIN, 'p') as MountOk
    await row.mount(made.context, 'web3', MAIN, 'p')
    await row.mount(made.context, 'web3', MAIN, 'p')
    await expect(row.read(made.context, first.mountId, '/', '', 0, 10)).rejects.toMatchObject({ code: 'invalid' })
    expect(MAX_MOUNTS).toBe(2048)
  })
})

describe('mount of a name (ERC-6821)', () => {
  const contracts = { [MAIN]: manualContract({ '/': 'from the contract' }), [OTHER]: manualContract({ '/': 'from the address record' }) }
  const web3 = (value: string) => ({ records: [{ type: 'web3', value }] })

  it('opens the contract the web3 record of a name under eth names, which is its contentcontract text record', async () => {
    const made = await mounted('site.eth', { contracts, names: { 'site.eth': { contentcontract: MAIN, addr: OTHER } } })
    expect(made.identity).toBe(`eip155:1:${MAIN}@4242`)
    expect(made.ethereum.lookups).toEqual(['site.eth'])
    expect(made.ethereum.names).toEqual([])
    expect(text((await made.read(made.id)).bytes)).toBe('from the contract')
  })

  it('opens the contract an eth: record names, with the chain label', async () => {
    const made = await mounted('site.eth', { contracts, names: { 'site.eth': { contentcontract: `eth:${MAIN}` } } })
    expect(made.identity).toBe(`eip155:1:${MAIN}@4242`)
  })

  it('opens the address of a name under eth when it has no web3 record', async () => {
    const made = await mounted('site.eth', { contracts, names: { 'site.eth': { addr: OTHER } } })
    expect(made.identity).toBe(`eip155:1:${OTHER}@4242`)
    expect(made.ethereum.names).toEqual(['site.eth'])
  })

  it('opens the contract the web3 record of a name in any namespace names, whoever answers for the namespace', async () => {
    const made = await mounted('site.zone', { contracts, services: { 'site.zone': web3(`web3://${MAIN}`) } })
    expect(made.identity).toBe(`eip155:1:${MAIN}@4242`)
    expect([...new Set(made.ethereum.codes)].sort()).toEqual(['ETH_NET_0_1_READONLY', 'NAMES_0_2_READONLY'])
    expect(made.ethereum.lookups).toEqual(['site.zone'])
    expect(text((await made.read(made.id)).bytes)).toBe('from the contract')
  })

  it('says a name with neither record stands for no site', async () => {
    expect(await rig({ names: { 'site.eth': {} } }).mount('site.eth')).toMatchObject({ problem: 'not-found', detail: 'This name has no web3:// site.' })
    expect(await rig({ names: { 'site.eth': 'unsupported' } }).mount('site.eth')).toMatchObject({ problem: 'not-found' })
    expect(await rig({ services: { 'site.zone': { records: [{ type: 'ipfs', value: 'ipfs://x' }] } } }).mount('site.zone')).toMatchObject({ problem: 'not-found', detail: 'This name has no web3:// site.' })
  })

  it('does not take the address of a name outside eth for its contract, since only ENS holds one', async () => {
    const made = rig({ contracts, services: { 'site.zone': {} } })
    expect(await made.mount('site.zone')).toMatchObject({ problem: 'not-found' })
    expect(made.ethereum.seen.filter((entry) => entry.fn === 'call')).toEqual([])
  })

  it('says a name with no resolver stands for no contract', async () => {
    expect(await rig({ names: { 'site.eth': 'none' } }).mount('site.eth')).toMatchObject({ problem: 'not-found', detail: 'This name has no resolver, so it stands for no contract.' })
    expect(await rig({}).mount('nobody.eth')).toMatchObject({ problem: 'not-found' })
  })

  it('refuses a name kept offchain, with words that say so, and follows nothing', async () => {
    const made = rig({ contracts, names: { 'site.eth': 'offchain' } })
    const result = await made.mount('site.eth') as MountFailed
    expect(result).toMatchObject({ mountId: null, problem: 'unsupported' })
    expect(result.detail).toContain('offchain')
    expect(made.ethereum.seen.filter((entry) => entry.fn === 'call')).toEqual([])
  })

  it('says no name service could read a name of a namespace nobody answers for, which is a try again', async () => {
    const made = rig({ names: { 'site.zone': { contentcontract: MAIN } } })
    expect(await made.mount('site.zone')).toMatchObject({ problem: 'unavailable', detail: 'No name service could read this name just now.' })
    expect(made.ethereum.names).toEqual([])
  })

  it('says the same when the person granted no name lookup', async () => {
    expect(await rig({ noNames: true, services: { 'site.zone': web3(`web3://${MAIN}`) } }).mount('site.zone')).toMatchObject({ problem: 'unavailable', detail: 'No name service could read this name just now.' })
  })

  it('refuses a name whose record names another chain, never opening it as a contract here', async () => {
    expect(await rig({ contracts, names: { 'site.eth': { contentcontract: `oeth:${MAIN}` } } }).mount('site.eth')).toMatchObject({ problem: 'unsupported' })
    expect(await rig({ contracts, services: { 'site.zone': web3(`web3://${MAIN}:10`) } }).mount('site.zone')).toMatchObject({ problem: 'unsupported', detail: expect.stringContaining('Optimism') })
  })

  it('opens a name whose record names an EthStorage contract as the directory it names on Ethereum, in either record', async () => {
    expect(await rig({ contracts, names: { 'site.eth': { contentcontract: `es-m:${MAIN}` } } }).mount('site.eth')).toMatchObject({ problem: null })
    expect(await rig({ contracts, services: { 'site.zone': web3(`web3://${MAIN}:es-m`) } }).mount('site.zone')).toMatchObject({ problem: null })
  })
})

describe('read', () => {
  it('answers the contract page with its status, headers and size', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: resourceContract(() => ({ status: 200, body: 'hello', headers: { 'content-type': 'text/plain', 'x-kept': 'yes' } })) } })
    const answer = await made.read(made.id, '/index', 'a=1')
    expect(answer.status).toBe(200)
    expect(text(answer.bytes)).toBe('hello')
    expect(answer).toMatchObject({ end: true })
    expect(answer.headers).toEqual(expect.arrayContaining([{ name: 'content-type', value: 'text/plain' }]))
  })

  it('serves a slice by offset', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: manualContract({ '/': 'abcdefghij' }) } })
    const answer = await made.read(made.id, '/', '', 3, 4)
    expect(text(answer.bytes)).toBe('defg')
    expect(answer.end).toBe(false)
  })

  it('serves the raw answer of a manual-mode contract as the page, as a Solidity fallback returns it', async () => {
    const raw = new TextEncoder().encode('Error: invalid path')
    const made = await mounted(MAIN, { contracts: { [MAIN]: withMode('manual', (data) => data.length === 1 ? raw : bytesAnswer('abi page')) } })
    const answer = await made.read(made.id, '/')
    expect(answer.status).toBe(200)
    expect(text(answer.bytes)).toBe('Error: invalid path')
    expect(answer).toMatchObject({ size: raw.length, end: true })
    expect(answer.headers).toEqual([{ name: 'content-type', value: 'text/html' }])
    expect(text((await made.read(made.id, '/other')).bytes)).toBe('abi page')
  })

  it('serves a manual-mode answer that is empty as a page that says the contract answered in a form web3:// does not read', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: withMode('manual', () => new Uint8Array(0)) } })
    const answer = await made.read(made.id, '/')
    expect(answer.status).toBe(502)
    expect(text(answer.bytes)).toBe('This contract answered, but not in a form web3:// reads.')
  })

  it('serves a contract that reverts as a page that says so, with a status the browser lets through', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: autoContract({ '': { types: [], answer: () => reasonRevert('no') } }) } })
    const answer = await made.read(made.id, '/')
    expect(answer.status).toBe(502)
    expect(answer.headers).toEqual([{ name: 'content-type', value: 'text/plain; charset=utf-8' }])
    expect(text(answer.bytes)).toBe('The contract refused this request.')
    expect(answer.size).toBe(answer.bytes.length)
    expect(answer.end).toBe(true)
  })

  it('refuses a path argument that is a name, and never looks the name up', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: autoContract({ balanceOf: { types: ['address'], answer: () => bytesAnswer('x') } }) }, names: { 'vitalik.eth': { addr: OTHER } } })
    const answer = await made.read(made.id, '/balanceOf/vitalik.eth', 'returns=(uint256)')
    expect(answer.status).toBe(400)
    expect(text(answer.bytes)).toBe('A name cannot be an argument of the path. Write the address it stands for.')
    expect(made.ethereum.names).toEqual([])
  })

  it('throws, for the browser to read as unavailable, when Ethereum cannot be asked', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: manualContract({ '/': 'hi' }) } })
    const down = { ...made.context, use: async () => null }
    await expect(made.row.read(down as unknown as typeof made.context, made.id, '/', '', 0, 10)).rejects.toMatchObject({ code: 'chain-unavailable' })
  })

  it('throws when the call is abandoned, and answers invalid for a mount it never made', async () => {
    const made = await mounted(MAIN, { contracts: { [MAIN]: manualContract({ '/': 'hi' }) } })
    const controller = new AbortController()
    controller.abort()
    await expect(made.row.read(contextOver(made.ethereum, controller.signal), made.id, '/', '', 0, 10)).rejects.toMatchObject({ code: 'aborted' })
    await expect(made.row.read(made.context, 'never-made', '/', '', 0, 10)).rejects.toMatchObject({ code: 'invalid' })
    await expect(made.row.read(made.context, 7, '/', '', 0, 10)).rejects.toMatchObject({ code: 'invalid' })
  })
})
