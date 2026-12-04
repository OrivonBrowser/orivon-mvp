import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMixedScoreClient } from '../mixed-score-client.js'
import type { MixedScoreClient } from '../mixed-score-client.js'
import { createOperationScore, OPERATION_WAIT_MS } from '../operation-score.js'
import { bucketOf } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import { NOT_RATED } from '../../../trust/operation-mix.js'
import type { CopyRead, OperationMix } from '../../../trust/operation-mix.js'
import { caip10For } from '../../../trust/operation-subject.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import type { ScoreSource } from '../../../trust/score-mix.js'

const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ID = caip10For({ chainId: 1, address: TOKEN })!
const SOURCE: ScoreSource = { id: 'https://first.example#first', name: 'Attila', address: 'https://first.example/score' }
const RATED: OperationMix = { shown: { level: 3, privacy: false, by: 'Attila' }, disagreeing: [], providers: [], functions: [], named: null }

describe('createOperationScore', () => {
  it('asks the providers for the CAIP-10 account of the contract, waiting 1500 ms, for the app it is for', async () => {
    const operationFor = vi.fn(async () => RATED)
    const lookup = createOperationScore({ scores: { operationFor } })
    expect(await lookup.scoreOf({ chainId: 1, address: TOKEN }, 'https://shop.example')).toBe(RATED)
    expect(operationFor).toHaveBeenCalledWith(ID, OPERATION_WAIT_MS, 'https://shop.example')
    expect(OPERATION_WAIT_MS).toBe(1500)
  })

  it('hands the providers the read of the contract\'s code identifier, to be made only when they ask, for the contract and the app it is for', async () => {
    const operationFor = vi.fn<MixedScoreClient['operationFor']>(async () => RATED)
    const copyOf = vi.fn(async (): Promise<CopyRead> => ({ kind: 'read', id: 'evmcode:eip155:1:0x00' }))
    const lookup = createOperationScore({ scores: { operationFor }, copyOf })
    expect(await lookup.scoreOf({ chainId: 1, address: TOKEN }, 'https://shop.example')).toBe(RATED)
    expect(operationFor).toHaveBeenCalledWith(ID, OPERATION_WAIT_MS, 'https://shop.example', expect.any(Function))
    expect(copyOf).not.toHaveBeenCalled()
    expect(await operationFor.mock.calls[0]?.[3]?.()).toEqual({ kind: 'read', id: 'evmcode:eip155:1:0x00' })
    expect(copyOf).toHaveBeenCalledWith({ chainId: 1, address: TOKEN }, 'https://shop.example')
  })

  it('reads not rated, and asks no one, for a chain or an address it has no subject for', async () => {
    const operationFor = vi.fn(async () => RATED)
    const lookup = createOperationScore({ scores: { operationFor } })
    expect(await lookup.scoreOf({ chainId: 'bip122:000000000019d6689c085ae165831e93', address: TOKEN })).toBe(NOT_RATED)
    expect(await lookup.scoreOf({ chainId: 1, address: 'vitalik.eth' })).toBe(NOT_RATED)
    expect(operationFor).not.toHaveBeenCalled()
  })

  it('reads not rated when asking fails', async () => {
    const lookup = createOperationScore({ scores: { operationFor: async () => { throw new Error('boom') } } })
    expect(await lookup.scoreOf({ chainId: 1, address: TOKEN })).toBe(NOT_RATED)
  })

  it('looks up by address alone when no code can be read', async () => {
    const operationFor = vi.fn<MixedScoreClient['operationFor']>(async () => RATED)
    await createOperationScore({ scores: { operationFor } }).scoreOf({ chainId: 1, address: TOKEN })
    expect(operationFor.mock.calls[0]).toHaveLength(3)
  })
})

describe('a provider that has not answered within the wait', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('reads not rated at 1500 ms without blocking, and answers the next ask from the lookup that carried on', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => { release = resolve })
    const bucket = bucketOf(ID, 2)
    const files: Record<string, FetchedJson> = {
      [`${SOURCE.address}/provider.json`]: { kind: 'ok', body: { standard: SCORE_STANDARD, name: 'Attila', bucketHexChars: 2 } },
      [`${SOURCE.address}/operation/${bucket}.json`]: { kind: 'ok', body: { standard: SCORE_STANDARD, subject: 'operation', bucket, entries: [{ id: ID, name: 'USDC', evaluated: '2026-10-03', trustlessity: { level: 3 } }] } }
    }
    const scores = createMixedScoreClient({
      sources: () => [SOURCE],
      mixOn: () => true,
      isDevEthName: () => false,
      fetchJson: async (url) => { if (url.includes('/operation/')) await held; return files[url] ?? { kind: 'missing' } }
    })
    const lookup = createOperationScore({ scores })
    let answered: OperationMix | undefined
    const first = lookup.scoreOf({ chainId: 1, address: TOKEN }).then((mix) => { answered = mix })
    await vi.advanceTimersByTimeAsync(OPERATION_WAIT_MS - 1)
    expect(answered).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    await first
    expect(answered?.shown).toBeNull()
    expect(answered?.providers).toEqual([{ name: 'Attila', first: true, says: 'asking' }])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect((await lookup.scoreOf({ chainId: 1, address: TOKEN })).shown).toEqual({ level: 3, privacy: false, by: 'Attila' })
  })
})
