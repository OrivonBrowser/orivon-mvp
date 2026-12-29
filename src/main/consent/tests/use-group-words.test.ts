import { describe, expect, it } from 'vitest'
import { useGroupWords } from '../use-group-words.js'

describe('the words of a group of a code in a list of uses', () => {
  it('is the module\'s title and the group in brackets', () => {
    expect(useGroupWords('Ethereum network', 'read')).toBe('Ethereum network (read)')
    expect(useGroupWords('IPFS', 'store')).toBe('IPFS (store)')
  })

  it('names a code by its own text when no module describes it', () => {
    expect(useGroupWords('XMR_0_1', 'send')).toBe('XMR_0_1 (send)')
  })
})
