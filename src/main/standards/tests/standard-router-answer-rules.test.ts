// The rules of an answer that the shape language cannot state: a call answer that sets exactly one of its fields.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createStandardRouter, type CodeProvider } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const never = new AbortController().signal
const transaction = { to: '0x' + '11'.repeat(20) }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function nodeAnswering (moduleCode: string, answer: unknown): CodeProvider {
  return { id: 'node', name: 'node', where: 'this computer', codes: [moduleCode], call: async () => answer }
}

/** A call of `profile` of an official network code, answered by one provider of the code itself. */
async function callAnswered (moduleCode: string, profile: string, answer: unknown): Promise<unknown> {
  const router = createStandardRouter({
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    providers: { providersFor: (code) => code === moduleCode ? [nodeAnswering(moduleCode, answer)] : [], coreFor: () => [] },
    now: Date.now
  })
  return await router.call({ ...topLevel(SITE, Date.now(), 10_000), code: profile, fn: 'call', args: [transaction] }, never)
}

async function code (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('an Ethereum call answer', () => {
  const eth = async (answer: unknown) => await callAnswered('ETH_NET_0_1', 'ETH_NET_0_1_READONLY', answer)

  it('accepts a call answer that sets exactly one of data, revert and offchainLookup', async () => {
    await expect(eth({ data: new Uint8Array([0]), revert: null, offchainLookup: null })).resolves.toMatchObject({ revert: null })
    await expect(eth({ data: null, revert: null, offchainLookup: new Uint8Array([0x55, 0x6f]) })).resolves.toMatchObject({ data: null })
  })

  it('refuses one that sets none or two as invalid', async () => {
    expect(await code(eth({ data: null, revert: null, offchainLookup: null }))).toBe('invalid')
    expect(await code(eth({ data: new Uint8Array([0]), revert: new Uint8Array([1]), offchainLookup: null }))).toBe('invalid')
  })
})

describe('a Gnosis call answer', () => {
  const gnosis = async (answer: unknown) => await callAnswered('GNOSIS_NET_0_1', 'GNOSIS_NET_0_1_READONLY', answer)

  it('accepts one that sets exactly one of data and revert', async () => {
    await expect(gnosis({ data: new Uint8Array([0]), revert: null })).resolves.toMatchObject({ revert: null })
    await expect(gnosis({ data: null, revert: new Uint8Array([8, 0xc3, 0x79, 0xa0]) })).resolves.toMatchObject({ data: null })
  })

  it('refuses one that sets none or both as invalid', async () => {
    expect(await code(gnosis({ data: null, revert: null }))).toBe('invalid')
    expect(await code(gnosis({ data: new Uint8Array([0]), revert: new Uint8Array([1]) }))).toBe('invalid')
  })
})
