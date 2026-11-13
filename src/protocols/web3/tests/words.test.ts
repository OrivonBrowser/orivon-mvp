import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CODES, Web3Error, type Web3ErrorCode } from '../errors.js'
import { problemOf, wordsFor } from '../words.js'

const SOURCE = new URL('..', import.meta.url)

/** Every reason the source gives an `invalid-url` error, read from the source so a new one cannot go without words. */
function invalidReasons (): string[] {
  const found = new Set<string>()
  for (const file of readdirSync(SOURCE).filter((name) => name.endsWith('.ts'))) {
    const text = readFileSync(new URL(file, SOURCE), 'utf8')
    for (const match of text.matchAll(/invalid\('([a-z-]+)'/g)) found.add(match[1] ?? '')
    for (const match of text.matchAll(/new Web3Error\('invalid-url', \{ reason: '([a-z-]+)'/g)) found.add(match[1] ?? '')
  }
  return [...found].sort()
}

describe('the words of a failure', () => {
  it('has a sentence of its own for every reason an address can be invalid', () => {
    const reasons = invalidReasons()
    expect(reasons.length).toBeGreaterThan(10)
    const generic = wordsFor(new Web3Error('invalid-url', { reason: 'no-such-reason' }))
    for (const reason of reasons) {
      const words = wordsFor(new Web3Error('invalid-url', { reason }))
      expect(words, reason).not.toBe(generic)
      expect(words.length, reason).toBeLessThanOrEqual(140)
    }
  })

  it('has words of at most 140 characters for every code', () => {
    for (const code of CODES) {
      const words = wordsFor(new Web3Error(code, { reason: 'x', what: 'x', chainName: 'Optimism' }))
      expect(words.length, code).toBeGreaterThan(10)
      expect(words.length, code).toBeLessThanOrEqual(140)
    }
  })

  it('never puts what a contract, a node or a name said into the words', () => {
    const hostile = '<script>alert(1)</script>'
    for (const code of CODES) {
      const error = new Web3Error(code, { reason: hostile, message: hostile, name: hostile, chain: hostile, what: hostile, suffix: hostile, step: hostile })
      expect(wordsFor(error), code).not.toContain('<')
    }
  })

  it('names the chain it does not read only when it is a name the table knows', () => {
    expect(wordsFor(new Web3Error('unsupported-chain', { chainName: 'Optimism' }))).toContain('Optimism')
    expect(wordsFor(new Web3Error('unsupported-chain', { chainName: null }))).not.toContain('null')
  })

  it('says what an offchain lookup is, apart from any other revert', () => {
    expect(wordsFor(new Web3Error('reverted', { offchainLookup: true }))).toContain('offchain')
    expect(wordsFor(new Web3Error('reverted', { offchainLookup: false }))).not.toContain('offchain')
  })
})

describe('how a mount that failed is reported', () => {
  const expected: Record<Web3ErrorCode, string> = {
    'invalid-url': 'refused',
    'unsupported-chain': 'unsupported',
    'name-not-found': 'not-found',
    'no-contract': 'not-found',
    reverted: 'refused',
    'bad-answer': 'refused',
    'too-large': 'refused',
    'unsupported-encoding': 'unsupported',
    'chain-unavailable': 'unavailable',
    'ethstorage-off': 'unsupported',
    'ethstorage-unavailable': 'unavailable',
    aborted: 'unavailable'
  }

  it.each(CODES.map((code) => [code, expected[code]] as const))('reports %s as %s', (code, problem) => {
    expect(problemOf(new Web3Error(code))).toBe(problem)
  })

  it('reports an offchain lookup as unsupported', () => {
    expect(problemOf(new Web3Error('reverted', { offchainLookup: true }))).toBe('unsupported')
  })
})
