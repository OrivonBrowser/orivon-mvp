import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../../contracts/index.js'
import { checkArgs } from '../../../../../standards/call-shape.js'
import type { FunctionSpec } from '../../../../../standards/module-format.js'
import cryptoRules from '../../../../../standards/official/crypto-rules-0-2.json' with { type: 'json' }
import { createEthRules } from '../../provider.js'
import { createEthTold } from '../rules.js'
import { claimData, KEYS, nodeWith, PATH, setTextData, toldOf, transaction, UNKNOWN } from './world.js'

type Fn = (context: IntegrationCallContext, ...args: unknown[]) => Promise<any>

const rules = (): Record<'read' | 'codeId' | 'landed', Fn> => {
  const second = createEthTold()
  return { ...createEthRules({ told: second.told }), ...second.functions } as never
}
const contextOf = (use: IntegrationCallContext['use']): IntegrationCallContext =>
  ({ depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use }) as never
const requestOf = (payload: Uint8Array): unknown => ({ scheme: 'secp256k1-ecdsa', path: PATH, payloadType: 'eth-transaction', payload })
const payload = transaction(claimData('alice'))

describe('the second reading among the Ethereum rules', () => {
  it('asks for what the browser knows of a call no reader claimed, then words it from the confirmed declaration', async () => {
    const eth = rules()
    const context = contextOf(nodeWith().use)
    const first = await eth.read(context, 'ETH_0_1', requestOf(payload), KEYS, {}, null)
    expect(first.more).toBe(true)
    expect(first.facts.headline).toMatch(UNKNOWN)

    const second = await eth.read(context, 'ETH_0_1', requestOf(payload), KEYS, { names: [] }, toldOf().told)
    expect(second).toMatchObject({ ok: true, names: ['alice.demo'], note: '[wallet] name call claim-name read, code proven, by demo.names' })
    expect(second.facts.headline).toBe('Register alice.demo')
    expect(second.more).toBeUndefined()
    expect(second.subjects).toEqual(first.subjects)
  })

  it('tells whether what a signed call sets is there, for the request it read', async () => {
    const eth = rules()
    const context = contextOf(nodeWith({ text: 'https://old.example' }).use)
    const request = requestOf(transaction(setTextData('alice', 'url', 'https://new.example')))
    expect(await eth.landed(context, 'ETH_0_1', request)).toBe('unread')
    await eth.read(context, 'ETH_0_1', request, KEYS, {}, toldOf().told)
    expect(await eth.landed(context, 'ETH_0_1', request)).toBe('pending')
    expect(await eth.landed(contextOf(nodeWith({ text: 'https://new.example' }).use), 'ETH_0_1', request)).toBe('landed')
    expect(await eth.landed(context, 'BTC_0_1', request)).toBe('unread')
  })

  it('names no copy for another coin, or for a subject that is no contract', async () => {
    const eth = rules()
    const context = contextOf(nodeWith().use)
    expect(await eth.codeId(context, 'BTC_0_1', `caip10:eip155:1:0x${'11'.repeat(20)}`)).toBeNull()
    expect(await eth.codeId(context, 'ETH_0_1', 'ens:someone.eth')).toBeNull()
  })

  it('is handed what the browser knows of a whole declared contract within the standard code\'s own limits', () => {
    const read = cryptoRules.functions.read as unknown as FunctionSpec
    const { told } = toldOf()
    expect((told as { declared: Array<{ contract: string }> }).declared[0]!.contract.length).toBeGreaterThan(256)
    expect(checkArgs(read, ['ETH_0_1', requestOf(payload), KEYS, null, told])).toMatchObject({ ok: true })
  })
})
