// What the Crypto takes of a node's answer about a coin: an answer that names no spender of a coin it calls spent is no answer.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../../contracts/index.js'
import { createBtcNode } from '../node.js'

const answering = (answer: unknown): ReturnType<typeof createBtcNode> => createBtcNode((async () => ({ getOutspend: async () => answer })) as unknown as IntegrationCallContext['use'])

describe('what spends an output', () => {
  it('is nothing, or a spender with the blocks that hold it', async () => {
    const spender = 'd'.repeat(64)
    expect(await answering({ spent: false, txid: null, height: null, confirmations: 0 }).outspend('aa', 0)).toEqual({ spent: false })
    expect(await answering({ spent: true, txid: spender, height: 5, confirmations: 3 }).outspend('aa', 0)).toEqual({ spent: true, txid: spender, confirmations: 3 })
    expect(await answering(null).outspend('aa', 0)).toBeNull()
  })

  it.each([
    ['a spent coin with no spender', { spent: true, txid: null, confirmations: 3 }],
    ['a count of blocks below zero', { spent: true, txid: 'd'.repeat(64), confirmations: -1 }],
    ['no word on whether it is spent', { confirmations: 3 }]
  ])('is no answer for %s', async (_name, answer) => {
    await expect(answering(answer).outspend('aa', 0)).rejects.toThrow()
  })
})
