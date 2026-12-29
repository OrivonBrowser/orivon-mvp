// What an installed Account is asked when the wallet wants several signatures in one call (`accountOperateMany`): the same steps each request of
// `accountOperate` passes, the capability word on the descriptor that serves each, one pinned key read for each path, and an answer that is exactly one
// string of bytes for each request or nothing.
import { compressedPublicKey } from '../../../../test/support/recorded-coin-bytes.js'
import { describe, expect, it, vi } from 'vitest'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { MAX_BATCH_REQUESTS } from '../../../wallet/account.js'
import type { CallScope, SignRequest } from '../../../wallet/account.js'
import { PAYLOAD_HANDLERS } from '../../../packages/wallet/account/handlers.js'
import { createIntegrationAccount } from '../integration-account.js'
import type { AccountCall } from '../integration-account.js'

const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const OTHER = Uint8Array.from({ length: 32 }, (_unused, at) => at + 90)
const ORIGIN = 'https://acct.example'
const ECDSA = 'secp256k1-ecdsa'
const PATH = 'm/9\'/0\'/0\'/0/0'
const PATH_TWO = 'm/9\'/0\'/0\'/0/1'
const PATH_PLAIN = 'm/8\'/0\'/0\'/0/0'
const MAX_SIGNATURE = 262_144

const descriptors: readonly AccountDescriptor[] = [
  { algorithm: { mode: 'hd-wallet', scheme: ECDSA, capabilities: ['sign', 'sign-many'] }, key: { keyList: ['m/9\'/0\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 1024 } },
  { algorithm: { mode: 'hd-wallet', scheme: ECDSA, capabilities: ['sign'] }, key: { keyList: ['m/8\'/0\'/0\'/{*}'], held: 'here' }, context: { maxPayloadSize: 1024 } }
]
const declaration: AccountIntegration = { type: 'account', id: 'acct', name: 'Test account', descriptors }
const entry = (over: Partial<IntegrationEntry> = {}): IntegrationEntry =>
  ({ id: `${ORIGIN}#acct`, principal: `integration:${ORIGIN}#acct`, type: 'account', key: 'account', origin: ORIGIN, builtIn: false, name: 'Test account', scope: 'browser', state: 'on', order: 0, declaration, installedAt: 1, ...over }) as IntegrationEntry

interface Behaviour {
  readonly signWith?: Uint8Array
  readonly keyAfterFirst?: Uint8Array
  /** What the Account answers to `accountOperateMany` instead of signing. */
  readonly many?: unknown
  readonly throws?: boolean
}

type Calls = Array<{ fn: string, args: readonly unknown[], scope: CallScope | undefined }>

/** An Account answering as the host of an integration would, with real signatures from `KEY` for each request of a batch. */
function account (behaviour: Behaviour = {}): { call: AccountCall, calls: Calls } {
  const calls: Calls = []
  let keyReads = 0
  const call: AccountCall = async (fn, args, scope) => {
    calls.push({ fn, args, scope })
    if (behaviour.throws === true && fn === 'accountOperateMany') throw new Error('down')
    switch (fn) {
      case 'accountGetKey': {
        keyReads += 1
        return { ok: true, publicKey: compressedPublicKey(keyReads > 1 && behaviour.keyAfterFirst !== undefined ? behaviour.keyAfterFirst : KEY) }
      }
      case 'accountOperateMany': {
        if (behaviour.many !== undefined) return behaviour.many
        const signatures: Uint8Array[] = []
        for (const request of args[1] as readonly SignRequest[]) {
          const outcome = await PAYLOAD_HANDLERS.get(request.payloadType)?.(request, { fingerprint: 0, privateKeyAt: () => (behaviour.signWith ?? KEY).slice() })
          if (outcome?.ok !== true) return { ok: false, reason: 'failed' }
          signatures.push(outcome.signature)
        }
        return { ok: true, signatures }
      }
      default: return undefined
    }
  }
  return { call, calls }
}

function setup (behaviour: Behaviour = {}, row: IntegrationEntry = entry()) {
  const made = account(behaviour)
  const strike = vi.fn()
  const provider = createIntegrationAccount({ entry: () => row, call: made.call, strike })
  const many = provider.accountOperateMany
  if (many === undefined) throw new Error('an installed Account has no accountOperateMany')
  return { provider, many: many.bind(provider), strike, calls: made.calls }
}

const digest = (at: number): Uint8Array => Uint8Array.from({ length: 32 }, (_unused, index) => (index * 7 + at) % 256)
const sign = (at: number, over: Partial<SignRequest> = {}): SignRequest => ({ scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: digest(at), context: {}, ...over })
const series = (count: number): SignRequest[] => Array.from({ length: count }, (_unused, at) => sign(at))
const fns = (calls: Calls): string[] => calls.map((call) => call.fn)

describe('several signatures asked of an installed Account in one call', () => {
  it('is one call with every request, each as accountOperate sends it, and one signature back for each in the order asked', async () => {
    const { many, calls, strike } = setup()
    const requests = [sign(1), sign(2, { path: PATH_TWO }), sign(3, { ownIndexes: [4, 4, 0] })]
    const result = await many('one', requests)
    expect(result.ok && result.signatures.map((signature) => signature.length)).toEqual([65, 65, 65])
    const asked = calls.filter((call) => call.fn === 'accountOperateMany')
    expect(asked).toHaveLength(1)
    expect(asked[0]?.args[0]).toBe('one')
    expect(asked[0]?.args[1]).toEqual([
      { scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: digest(1), context: {} },
      { scheme: ECDSA, path: PATH_TWO, payloadType: 'digest-ecdsa', payload: digest(2), context: {} },
      { scheme: ECDSA, path: PATH, payloadType: 'digest-ecdsa', payload: digest(3), context: {}, ownIndexes: [4, 0] }
    ])
    expect(strike).not.toHaveBeenCalled()
  })

  it('reads the key of each distinct path once, before the Account signs, and with the call it serves', async () => {
    const { many, calls } = setup()
    const scope: CallScope = { serving: {} }
    await many('one', [sign(1), sign(2), sign(3, { path: PATH_TWO }), sign(4, { path: PATH_TWO })], scope)
    expect(fns(calls)).toEqual(['accountGetKey', 'accountGetKey', 'accountOperateMany'])
    expect(calls.map((call) => (call.args[1] as { path?: string }).path).slice(0, 2)).toEqual([PATH, PATH_TWO])
    expect(calls.every((call) => call.scope === scope)).toBe(true)
  })

  it('accepts as many requests as one call may carry and refuses none, an empty list and more, before the Account is asked', async () => {
    const full = setup()
    expect((await full.many('one', series(MAX_BATCH_REQUESTS))).ok).toBe(true)
    expect(MAX_BATCH_REQUESTS).toBe(8)
    const single = setup()
    expect((await single.many('one', series(1))).ok).toBe(true)
    for (const requests of [[], series(MAX_BATCH_REQUESTS + 1), 'two', null, { length: 2 }]) {
      const { many, calls, strike } = setup()
      expect(await many('one', requests as never)).toEqual({ ok: false, reason: 'unsupported' })
      expect(calls).toEqual([])
      expect(strike).not.toHaveBeenCalled()
    }
  })

  it('answers unsupported, without asking the Account, when the descriptor that serves any request does not list sign-many', async () => {
    const { many, calls, strike } = setup()
    expect(await many('one', [sign(1), sign(2, { path: PATH_PLAIN })])).toEqual({ ok: false, reason: 'unsupported' })
    expect(await many('one', [sign(1, { path: PATH_PLAIN })])).toEqual({ ok: false, reason: 'unsupported' })
    expect(calls).toEqual([])
    expect(strike).not.toHaveBeenCalled()
    const plain: AccountIntegration = { ...declaration, descriptors: [{ ...descriptors[0] as AccountDescriptor, algorithm: { mode: 'hd-wallet', scheme: ECDSA, capabilities: ['sign'] } }] }
    const without = setup({}, entry({ declaration: plain }))
    expect(await without.many('one', series(2))).toEqual({ ok: false, reason: 'unsupported' })
    expect(without.calls).toEqual([])
  })

  it('does not take sign-many for a sign: a descriptor that lists the word alone serves nothing', async () => {
    const only: AccountIntegration = { ...declaration, descriptors: [{ ...descriptors[0] as AccountDescriptor, algorithm: { mode: 'hd-wallet', scheme: ECDSA, capabilities: ['sign-many'] } }] }
    const { many, provider, calls } = setup({}, entry({ declaration: only }))
    expect(await many('one', series(2))).toEqual({ ok: false, reason: 'unsupported' })
    expect(await provider.accountOperate('one', sign(1))).toEqual({ ok: false, reason: 'unsupported' })
    expect(calls).toEqual([])
  })

  it('holds each request to what accountOperate holds one to, and asks the Account for nothing when any request fails it', async () => {
    const chained = entry({ declaration: { ...declaration, descriptors: [{ ...descriptors[0] as AccountDescriptor, context: { chain: 'ethereum', maxPayloadSize: 1024 } }] } })
    const cases: Array<[string, SignRequest, 'unsupported' | 'path-not-served' | 'payload-too-large', IntegrationEntry?]> = [
      ['a payload type that is no word', sign(2, { payloadType: 'made up' }), 'unsupported'],
      ['a payload that is not bytes', sign(2, { payload: 'text' as never }), 'unsupported'],
      ['a scheme no descriptor has', sign(2, { scheme: 'ed25519' }), 'unsupported'],
      ['a path the key list does not hold', sign(2, { path: 'm/44\'/0\'/0\'/0/0' }), 'path-not-served'],
      ['an empty path', sign(2, { path: '' }), 'path-not-served'],
      ['a payload past maxPayloadSize', sign(2, { payload: new Uint8Array(1025) }), 'payload-too-large'],
      ['a chain the descriptor does not name', sign(2, { context: { chain: 'bitcoin' } }), 'unsupported', chained],
      ['receive indexes that are not a list', sign(2, { ownIndexes: 7 as never }), 'unsupported'],
      ['more receive indexes than a request may name', sign(2, { ownIndexes: Array.from({ length: 101 }, (_unused, at) => at) }), 'unsupported'],
      ['a request that is nothing', undefined as never, 'unsupported']
    ]
    for (const [name, bad, reason, row] of cases) {
      const { many, calls, strike } = setup({}, row)
      expect(await many('one', [sign(1, row === undefined ? {} : { context: { chain: 'ethereum' } }), bad]), name).toEqual({ ok: false, reason })
      expect(calls, name).toEqual([])
      expect(strike, name).not.toHaveBeenCalled()
    }
  })

  it('leaves a payload type that is a word to the Account, and passes on what it answers', async () => {
    const { many, calls, strike } = setup({ many: { ok: false, reason: 'unsupported' } })
    expect(await many('one', [sign(1), sign(2, { payloadType: 'made-up' })])).toEqual({ ok: false, reason: 'unsupported' })
    expect(calls.find((call) => call.fn === 'accountOperateMany')?.args[1]).toMatchObject([{ payloadType: 'digest-ecdsa' }, { payloadType: 'made-up' }])
    expect(strike).not.toHaveBeenCalled()
  })

  it('serves no password entry: a batch is of signatures, and a vault answers one entry at a time', async () => {
    const vault: AccountIntegration = { type: 'account', id: 'vault', name: 'Vault', descriptors: [{ algorithm: { mode: 'symmetric', scheme: 'os-keyring', capabilities: ['password-entry', 'sign-many'] }, key: { keyList: [], held: 'here' }, context: { maxPayloadSize: 16_384 } }] }
    const { many, calls } = setup({}, entry({ declaration: vault }))
    const entryRequest: SignRequest = { scheme: 'os-keyring', path: '', payloadType: 'password-entry', payload: new Uint8Array(2), context: {} }
    expect(await many('v', [entryRequest, entryRequest])).toEqual({ ok: false, reason: 'unsupported' })
    expect(calls).toEqual([])
  })

  it('is refused for an Account that is off, and for an id that is no word', async () => {
    const off = setup({}, entry({ state: 'off' }))
    expect(await off.many('one', series(2))).toEqual({ ok: false, reason: 'unknown-account' })
    const { many, calls } = setup()
    expect(await many('not a word!', series(2))).toEqual({ ok: false, reason: 'unknown-account' })
    expect(calls).toEqual([])
  })

  it('is refused when the Account answers another key for a path than the one it first gave, though it signs with that key', async () => {
    const { many, strike, calls } = setup({ keyAfterFirst: OTHER, signWith: OTHER })
    expect((await many('one', series(1))).ok).toBe(true)
    expect(await many('one', series(2))).toEqual({ ok: false, reason: 'failed' })
    expect(strike).toHaveBeenCalledOnce()
    expect(fns(calls).filter((fn) => fn === 'accountOperateMany')).toHaveLength(1)
  })

  it('returns the signatures as answered, whatever they are, because the wallet judges each by the rules of its payload type', async () => {
    const odd = [Uint8Array.from([1, 2, 3]), new Uint8Array(0), new Uint8Array(MAX_SIGNATURE)]
    const { many, strike } = setup({ many: { ok: true, signatures: odd } })
    expect(await many('one', series(3))).toEqual({ ok: true, signatures: odd })
    expect(strike).not.toHaveBeenCalled()
    const other = setup({ signWith: OTHER })
    expect((await other.many('one', series(2))).ok).toBe(true)
    expect(other.strike).not.toHaveBeenCalled()
  })

  it.each([
    ['one signature too few', (n: number) => Array.from({ length: n - 1 }, () => new Uint8Array(65))],
    ['one signature too many', (n: number) => Array.from({ length: n + 1 }, () => new Uint8Array(65))],
    ['no signatures', () => []],
    ['a signature that is text', (n: number) => Array.from({ length: n }, (_unused, at) => at === 1 ? 'AAAA' : new Uint8Array(65))],
    ['a signature past the bound', (n: number) => Array.from({ length: n }, (_unused, at) => new Uint8Array(at === 2 ? MAX_SIGNATURE + 1 : 65))],
    ['a hole where a signature belongs', (n: number) => { const list: unknown[] = Array.from({ length: n }, () => new Uint8Array(65)); delete list[1]; return list }],
    ['signatures that are no list', () => new Uint8Array(65 * 3)],
    ['signatures that are one signature', () => new Uint8Array(65)]
  ])('is refused as bad-signature, and counted once, for %s', async (_name, make) => {
    const { many, strike } = setup({ many: { ok: true, signatures: make(3) } })
    expect(await many('one', series(3))).toEqual({ ok: false, reason: 'bad-signature' })
    expect(strike).toHaveBeenCalledOnce()
  })

  it('is refused as bad-signature, and counted, for a success that names no signatures at all', async () => {
    const { many, strike } = setup({ many: { ok: true, signature: new Uint8Array(65) } })
    expect(await many('one', series(2))).toEqual({ ok: false, reason: 'bad-signature' })
    expect(strike).toHaveBeenCalledOnce()
  })

  it('passes on the reasons of an Account that will not sign, such as a person who rejected it on a device, and any other word as a failure', async () => {
    for (const reason of ['rejected', 'locked', 'needs-setup', 'unsupported', 'payload-too-large']) {
      const { many, strike } = setup({ many: { ok: false, reason } })
      expect(await many('one', series(2))).toEqual({ ok: false, reason })
      expect(strike).not.toHaveBeenCalled()
    }
    for (const reason of ['bad-signature', 'made-up', 7, undefined]) {
      const { many, strike } = setup({ many: { ok: false, reason } })
      expect(await many('one', series(2))).toEqual({ ok: false, reason: 'failed' })
      expect(strike).not.toHaveBeenCalled()
    }
    expect(await setup({ throws: true }).many('one', series(2))).toEqual({ ok: false, reason: 'failed' })
    expect(await setup({ many: 'nothing' }).many('one', series(2))).toEqual({ ok: false, reason: 'failed' })
  })

  it('sends the Account the id and the requests and nothing of who asks', async () => {
    const { many, calls } = setup()
    await many('one', series(2), { serving: {} })
    const sent = calls.find((call) => call.fn === 'accountOperateMany')
    expect(sent?.args).toHaveLength(2)
    expect(JSON.stringify(sent?.args, (_key, value: unknown) => value instanceof Uint8Array ? 'bytes' : value)).not.toMatch(/caller|origin|onBehalfOf/)
  })
})
