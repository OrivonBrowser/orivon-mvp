import { describe, expect, it, vi } from 'vitest'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import type { BuiltinVerifier } from '../builtin-providers/environment.js'
import { createEthProvenRead } from '../builtin-providers/eth-net.js'

const ADDRESS = '0x00000000000000000000000000000000000000aa'
const signal = new AbortController().signal

const answered = (result: unknown, proven: boolean, block?: number): EthRpcReply => ({ ok: true, result, answeredBy: { provider: proven ? 'helios' : 'fixture', proven, ...(block === undefined ? {} : { block }) } })

function verifierOf (reply: EthRpcReply): { verifier: BuiltinVerifier, asked: ReturnType<typeof vi.fn> } {
  const asked = vi.fn(async () => reply)
  return { verifier: { verifierEthRpc: asked } as unknown as BuiltinVerifier, asked }
}

describe('the browser\'s own read of Ethereum that keeps whether the light client proved it', () => {
  it('sends the request of the module\'s function as the caller it was made for, and returns the proof flag and block', async () => {
    const { verifier, asked } = verifierOf(answered('0xde0b6b3a7640000', true, 4242))
    const read = createEthProvenRead(verifier)
    const answer = await read('getBalance', [ADDRESS, 'latest'], { caller: 'internal:wallet', signal, deadlineMs: 15_000 })
    expect(answer).toEqual({ value: '0xde0b6b3a7640000', proven: true, block: 4242 })
    expect(asked).toHaveBeenCalledExactlyOnceWith('internal:wallet', 'eth_getBalance', [ADDRESS, 'latest'], 15_000, undefined, signal, undefined)
  })

  it('reads on the route of the site it serves, and on the caller\'s own when no site is named', async () => {
    const { verifier, asked } = verifierOf(answered('0x1', true))
    const read = createEthProvenRead(verifier)
    await read('getBalance', [ADDRESS], { caller: 'internal:payments', onBehalfOf: 'https://shop.example', signal, deadlineMs: 1000 })
    expect(asked.mock.calls[0]?.[0]).toBe('https://shop.example')
    await read('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000 })
    expect(asked.mock.calls[1]?.[0]).toBe('internal:wallet')
  })

  it('says unproven for an answer the client did not check, such as a fixture\'s', async () => {
    const { verifier } = verifierOf(answered('0x1', false))
    const answer = await createEthProvenRead(verifier)('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000 })
    expect(answer.proven).toBe(false)
    expect(answer).not.toHaveProperty('block')
  })

  it('asks a test network only when it is named', async () => {
    const { verifier, asked } = verifierOf(answered('0x0', true))
    await createEthProvenRead(verifier)('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000, network: 'sepolia' })
    expect(asked.mock.calls[0]?.[6]).toBe('sepolia')
  })

  it('refuses a function that writes, and an unknown one, without asking the host', async () => {
    const { verifier, asked } = verifierOf(answered('0x', true))
    const read = createEthProvenRead(verifier)
    await expect(read('sendRawTransaction', [new Uint8Array([1])], { caller: 'internal:wallet', signal, deadlineMs: 1000 })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(read('constructor', [], { caller: 'internal:wallet', signal, deadlineMs: 1000 })).rejects.toMatchObject({ code: 'unavailable' })
    expect(asked).not.toHaveBeenCalled()
  })

  it('throws what the provider would for a client that cannot answer', async () => {
    const { verifier } = verifierOf({ ok: false, failure: 'unavailable', reason: 'the light client is syncing' })
    await expect(createEthProvenRead(verifier)('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000 })).rejects.toMatchObject({ code: 'unavailable' })
  })
})
