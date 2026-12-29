// The browser's own send of a payment the person signed, over the real router and Orivon's own codes with fake nodes: only bytes a signature made go out, as they are, to the nodes of the code the
// Crypto names for the asset; and what a node said is told apart from a node that had the bytes and said nothing, and from nobody having had them.
import { describe, expect, it } from 'vitest'
import type { SignedSend } from '../../../contracts/index.js'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { fail } from '../../../broker/errors.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { createBroadcastSigned } from '../broadcast-signed.js'
import type { SignedTransaction } from '../broadcast-signed.js'
import { createSignedBytes } from '../signed-bytes.js'

const RAW = '02f86b'
const BYTES = Uint8Array.from([0x02, 0xf8, 0x6b])
const ORIGIN = 'https://shop.example'
const PAYMENT = { caller: PAYMENTS_PRINCIPAL, internal: true } as const
const SENDS: readonly SignedSend[] = [
  { code: 'ETH_0_1', node: 'ETH_NET_0_1', fn: 'sendRawTransaction', takes: 'bytes' },
  { code: 'ETH_0_1', node: 'SEPOLIA_NET_0_1', fn: 'sendRawTransaction', takes: 'bytes', assets: ['ETH@sepolia', 'USDC@sepolia'] }
]

type Answer = () => unknown
interface World { readonly answers: Readonly<Record<string, readonly Answer[]>>, readonly sends?: readonly SignedSend[], readonly modules?: readonly StandardModule[], readonly signed?: boolean }

function world ({ answers, sends = SENDS, modules = OFFICIAL_MODULES, signed: finished = true }: World) {
  const asked: { node: string, at: number, fn: string, args: readonly unknown[], caller: string | undefined, for: string | undefined }[] = []
  const registry = createStandardRegistry([...modules])
  const router: ReturnType<typeof createStandardRouter> = createStandardRouter({
    registry: registry.asView(),
    now: Date.now,
    providers: {
      providersFor: (code) => (answers[code] ?? []).map((answer, at): CodeProvider => ({
        id: `${code}-${String(at)}`, name: 'a node', where: 'a server', codes: [code],
        async call (_code, fn, args, context) {
          const parties = router.partiesOf(context)
          asked.push({ node: code, at, fn, args, caller: parties?.caller, for: parties?.onBehalfOf })
          return answer()
        }
      })),
      coreFor: () => []
    }
  })
  const signed = createSignedBytes()
  if (finished) signed.finished('ETH_0_1', BYTES, PAYMENT)
  const send = createBroadcastSigned({ callInternal: router.callInternal, sends: (code) => sends.filter((each) => each.code === code), signed })
  const ask = async (over: Partial<SignedTransaction> = {}): ReturnType<typeof send> => await send({ code: 'ETH_0_1', raw: RAW, origin: ORIGIN, signal: new AbortController().signal, ...over })
  return { asked, signed, ask }
}

const HASH = `0x${'ab'.repeat(32)}`
const taken = (): string => HASH
const refusing = (code: Parameters<typeof fail>[0]) => () => { throw fail(code, 'no') }

describe('the bytes the browser sends', () => {
  it('are the signed ones, handed to the first node alone when it takes them, as the browser\'s own call for the paying site', async () => {
    const w = world({ answers: { ETH_NET_0_1: [taken, taken] } })
    expect(await w.ask()).toBe('sent')
    expect(w.asked).toEqual([{ node: 'ETH_NET_0_1', at: 0, fn: 'sendRawTransaction', args: [BYTES], caller: PAYMENTS_PRINCIPAL, for: ORIGIN }])
  })

  it('are none but those a signature was finished into: any other bytes are handed to nobody', async () => {
    const w = world({ answers: { ETH_NET_0_1: [taken] } })
    for (const raw of ['02f86c', '02f8', `${RAW}00`, '', `0x${RAW}`, 'zz']) expect(await w.ask({ raw })).toBe('unsent')
    expect(await world({ answers: { ETH_NET_0_1: [taken] }, signed: false }).ask()).toBe('unsent')
    expect(w.asked).toEqual([])
  })

  it('are of the coin they were signed for alone', async () => {
    const w = world({ answers: { BTC_NET_0_1: [() => 'ab'.repeat(32)] }, sends: [{ code: 'BTC_0_1', node: 'BTC_NET_0_1', fn: 'broadcastTransaction', takes: 'bytes' }] })
    expect(await w.ask({ code: 'BTC_0_1' })).toBe('unsent')
    expect(w.asked).toEqual([])
    w.signed.finished('BTC_0_1', { txHex: RAW, note: 'not hex' }, PAYMENT)
    expect(await w.ask({ code: 'BTC_0_1' })).toBe('sent')
  })

  it('are never what a site had signed, whatever it calls itself, for that is the site\'s to send', async () => {
    const w = world({ answers: { ETH_NET_0_1: [taken] }, signed: false })
    for (const parties of [{ caller: ORIGIN as never }, { caller: ORIGIN as never, internal: true as const }, { caller: PAYMENTS_PRINCIPAL }, undefined]) w.signed.finished('ETH_0_1', BYTES, parties)
    expect(await w.ask()).toBe('unsent')
    expect(w.asked).toEqual([])
  })

  it('are those of a payment of an earlier launch too, once its file was read', async () => {
    const w = world({ answers: { ETH_NET_0_1: [taken] }, signed: false })
    w.signed.readBack('ETH_0_1', RAW)
    expect(await w.ask()).toBe('sent')
  })

  it.each([['hex', RAW], ['0x-hex', `0x${RAW}`]] as const)('are written as the node\'s function takes them: %s', async (takes, text) => {
    const eth = OFFICIAL_MODULES.find((module) => module.code === 'ETH_NET_0_1') as StandardModule
    const spec = eth.functions['sendRawTransaction'] as StandardModule['functions'][string]
    const texted = { ...eth, functions: { ...eth.functions, sendRawTransaction: { ...spec, args: [{ name: 'transaction', type: { kind: 'string', maxLength: 64 } }] } } } as unknown as StandardModule
    const w = world({ answers: { ETH_NET_0_1: [taken] }, modules: [texted], sends: [{ code: 'ETH_0_1', node: 'ETH_NET_0_1', fn: 'sendRawTransaction', takes }] })
    expect(await w.ask()).toBe('sent')
    expect(w.asked[0]?.args).toEqual([text])
  })
})

describe('the nodes a transaction goes to', () => {
  it('are those named for its asset, and those named for no asset for every other payment', async () => {
    const w = world({ answers: { ETH_NET_0_1: [taken], SEPOLIA_NET_0_1: [taken] } })
    for (const asset of ['USDC@sepolia', 'USDC', undefined]) expect(await w.ask(asset === undefined ? {} : { asset })).toBe('sent')
    expect(w.asked.map((each) => each.node)).toEqual(['SEPOLIA_NET_0_1', 'ETH_NET_0_1', 'ETH_NET_0_1'])
  })

  it('are never those of another network when the ones named are not there', async () => {
    const w = world({ answers: { ETH_NET_0_1: [taken] } })
    expect(await w.ask({ asset: 'USDC@sepolia' })).toBe('unsent')
    expect(w.asked).toEqual([])
  })

  it('are nobody while no Crypto names any for the coin, or for the asset', async () => {
    expect(await world({ answers: { ETH_NET_0_1: [taken] }, sends: [] }).ask()).toBe('unsent')
    expect(await world({ answers: { ETH_NET_0_1: [taken], SEPOLIA_NET_0_1: [taken] }, sends: SENDS.slice(1) }).ask({ asset: 'ETH' })).toBe('unsent')
  })
})

describe('what a send came to', () => {
  it('is refused only when the node read the bytes and refused them', async () => {
    expect(await world({ answers: { ETH_NET_0_1: [refusing('invalid')] } }).ask()).toBe('refused')
  })

  it.each([
    ['ran out of time', refusing('timeout')],
    ['had no room', refusing('limit')],
    ['gave an answer that is not one', () => ({ hash: HASH })]
  ])('is unknown after a node that %s, and no second node is handed the bytes', async (_what, answer) => {
    const w = world({ answers: { ETH_NET_0_1: [answer, taken] } })
    expect(await w.ask()).toBe('unknown')
    expect(w.asked).toHaveLength(1)
  })

  it.each([
    ['could not be reached', refusing('unavailable')],
    ['crashed', () => { throw new Error('gone') }]
  ])('is what the next node says after one that %s, and unknown when there is no other: it was handed the bytes all the same', async (_what, answer) => {
    const w = world({ answers: { ETH_NET_0_1: [answer, taken] } })
    expect(await w.ask()).toBe('sent')
    expect(w.asked.map((each) => each.args)).toEqual([[BYTES], [BYTES]])
    expect(await world({ answers: { ETH_NET_0_1: [answer] } }).ask()).toBe('unknown')
  })

  it('is unknown when the browser stops waiting for a node that has the bytes, and unsent when it stopped before', async () => {
    const stop = new AbortController()
    const w = world({ answers: { ETH_NET_0_1: [async () => { setImmediate(() => { stop.abort() }); return await new Promise(() => {}) }] } })
    expect(await w.ask({ signal: stop.signal })).toBe('unknown')
    expect(await w.ask({ signal: stop.signal })).toBe('unsent')
    expect(w.asked).toHaveLength(1)
  })

  it('is unsent while there is no node to ask', async () => {
    expect(await world({ answers: {} }).ask()).toBe('unsent')
  })
})
