import { decodeFunctionData, encodeFunctionResult, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { keyOf } from '../../integration/name.js'
import { REGISTRY, WRAPPER } from '../../integration/pins.js'
import { MAX_BYTES } from '../managed.js'
import type { LimoFetch } from '../managed.js'
import { OG_LIMO_WRAPPER, createOgLimoNames } from '../resolver.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PERSON = `0x${'11'.repeat(20)}` as const
const abi = parseAbi(['function owner(bytes32) view returns (address)'])

class Told extends Error {
  constructor (readonly kind: 'refusal' | 'unavailable', message: string) { super(message) }
}
const OPTIONS = { refusal: (reason: string): Error => new Told('refusal', reason), unavailable: (words: string): Error => new Told('unavailable', words) }

/** A chain whose registry says `owners` (by label) hold names, asked as the call's `use` gives it. */
function chainOf (owners: Record<string, Hex>, options: { fails?: boolean, proves?: boolean, none?: boolean } = {}) {
  const asked: string[] = []
  const use = (async (code: string, asking?: { proof?: string }) => {
    asked.push(`${code}:${asking?.proof ?? 'none'}`)
    if (options.none === true) return null
    const answer = (value: unknown): unknown => {
      if (options.fails === true) throw Object.assign(new Error('no node answered'), { code: 'unavailable' })
      return { value, proven: options.proves !== false }
    }
    return {
      getBlock: async () => answer({ number: 100, hash: '0xab' }),
      call: async (transaction: { to: string, data: Uint8Array }) => {
        expect(transaction.to).toBe(REGISTRY)
        const { args } = decodeFunctionData({ abi, data: `0x${Buffer.from(transaction.data).toString('hex')}` })
        const label = Object.keys(owners).find((each) => keyOf(each) === args[0])
        const owner = label === undefined ? `0x${'00'.repeat(20)}` as const : owners[label] as Hex
        return answer({ data: Buffer.from(encodeFunctionResult({ abi, functionName: 'owner', result: owner }).slice(2), 'hex'), revert: null, offchainLookup: null })
      }
    }
  }) as unknown as IntegrationCallContext['use']
  return { use, asked }
}

const contextOf = (use: IntegrationCallContext['use'], signal = new AbortController().signal): IntegrationCallContext =>
  ({ use, signal, deadlineAt: Number.MAX_SAFE_INTEGER, progress: () => {} }) as unknown as IntegrationCallContext

const reply = (body: unknown, status = 200): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

function namesOver (owners: Record<string, Hex>, respond: () => Response | Promise<Response>, options: Parameters<typeof chainOf>[1] = {}) {
  const requests: { url: string, init: RequestInit }[] = []
  const fetch: LimoFetch = async (url, init) => { requests.push({ url, init }); return await respond() }
  const chain = chainOf(owners, options)
  const names = createOgLimoNames({ ...OPTIONS, fetch })
  return { resolve: async (host: unknown, signal?: AbortSignal) => await names.resolve(contextOf(chain.use, signal), host), requests, asked: chain.asked }
}

const managed = (name: string, value: unknown) => () => reply({ name, primary: false, active: true, managed: value })
const told = async (promise: Promise<unknown>): Promise<Told> => {
  const error = await promise.then(() => undefined, (thrown: unknown) => thrown)
  expect(error).toBeInstanceOf(Told)
  return error as Told
}
const NOTHING = { ownerDefault: null, records: [], provenance: { by: 'og.limo', proven: false } }

describe('createOgLimoNames', () => {
  it.each([['the 2022 wrapper', WRAPPER], ['the OG.LIMO wrapper', OG_LIMO_WRAPPER]])('answers the address og.limo keeps for a name %s holds, never as proven', async (_which, wrapper) => {
    const { resolve, requests, asked } = namesOver({ circus: wrapper }, managed('circus.og', `ipfs://${CID}`))
    expect(await resolve('circus.og')).toEqual({ ownerDefault: null, records: [{ type: 'ipfs', value: `ipfs://${CID}` }], provenance: { by: 'og.limo', proven: false } })
    expect(requests.map((request) => request.url)).toEqual(['https://og.limo/api/ipfs-site?name=circus.og'])
    expect(requests[0]?.init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store' })
    expect(requests[0]?.init.signal).toBeInstanceOf(AbortSignal)
    expect(asked).toEqual(['ETH_NET_0_1_READONLY:only'])
  })

  it('asks og.limo nothing about a name no wrapper holds, nor about one nobody holds', async () => {
    const { resolve, requests } = namesOver({ mine: PERSON }, managed('mine.og', `ipfs://${CID}`))
    expect(await resolve('mine.og')).toEqual(NOTHING)
    expect(await resolve('free.og')).toEqual(NOTHING)
    expect(requests).toEqual([])
  })

  it('answers nothing, with no request at all, for a host that is not one label of letters, digits and hyphens under .og', async () => {
    const { resolve, requests, asked } = namesOver({ circus: WRAPPER }, managed('circus.og', `ipfs://${CID}`))
    for (const host of ['circus.eth', 'me.circus.og', '-circus.og', 'circus-.og', 'xn--vitlik-6qa.og', `${'a'.repeat(33)}.og`, '.og', 'og']) expect(await resolve(host), host).toEqual(NOTHING)
    expect(requests).toEqual([])
    expect(asked).toEqual([])
  })

  it('refuses what is no host', async () => {
    const { resolve, asked } = namesOver({}, managed('a.og', null))
    for (const host of ['not a name!', 'Circus.og', 'cir_cus.og', '', 42]) expect((await told(resolve(host))).kind, String(host)).toBe('refusal')
    expect(asked).toEqual([])
  })

  it('answers nothing when og.limo keeps no address', async () => {
    expect(await namesOver({ circus: WRAPPER }, managed('circus.og', null)).resolve('circus.og')).toEqual(NOTHING)
  })

  it.each([
    ['an answer about another name', managed('other.og', `ipfs://${CID}`)],
    ['no address member', () => reply({ name: 'circus.og' })],
    ['an address that is not text', managed('circus.og', 7)],
    ['an address with a path', managed('circus.og', `ipfs://${CID}/index.html`)],
    ['a web address', managed('circus.og', 'https://example.org/')],
    ['text that is no identifier', managed('circus.og', 'ipfs://nothing')],
    ['a list', () => reply([])],
    ['no JSON', () => reply('<html>')],
    ['more than 4 KB', () => reply({ name: 'circus.og', managed: `ipfs://${CID}`, pad: 'x'.repeat(MAX_BYTES) })]
  ])('fails in words for %s', async (_what, respond) => {
    const error = await told(namesOver({ circus: WRAPPER }, respond).resolve('circus.og'))
    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('circus.og has no site on Ethereum that Orivon could open, and og.limo answered something that Orivon cannot use.')
  })

  it.each([
    ['does not answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['answers an error status', () => reply({ name: 'circus.og', managed: `ipfs://${CID}` }, 503)],
    ['does not know the name', () => reply({ status: 'error', error: 'UNREGISTERED_NAME' }, 404)]
  ])('says og.limo could not be asked when it %s', async (_what, respond) => {
    const error = await told(namesOver({ circus: WRAPPER }, respond).resolve('circus.og'))
    expect(error.kind).toBe('unavailable')
    expect(error.message).toBe('circus.og has no site on Ethereum that Orivon could open, and og.limo could not be asked.')
  })

  it('fails, and asks og.limo nothing, when the registry cannot be read proven', async () => {
    for (const options of [{ fails: true }, { proves: false }, { none: true }]) {
      const { resolve, requests } = namesOver({ circus: WRAPPER }, managed('circus.og', `ipfs://${CID}`), options)
      expect((await told(resolve('circus.og'))).kind, JSON.stringify(options)).toBe('unavailable')
      expect(requests).toEqual([])
    }
  })

  it('asks nothing for a call that is no longer wanted', async () => {
    const { resolve, requests, asked } = namesOver({ circus: WRAPPER }, managed('circus.og', `ipfs://${CID}`))
    expect((await told(resolve('circus.og', AbortSignal.abort()))).message).toBe('circus.og could not be checked in time.')
    expect(requests).toEqual([])
    expect(asked).toEqual([])
  })
})
