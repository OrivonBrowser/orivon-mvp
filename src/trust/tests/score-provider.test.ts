import { describe, expect, it } from 'vitest'
import { SCORE_STANDARD, findEvaluation, parseDescriptor, scoreIdOf, verdictToShow } from '../score-provider.js'
import type { ProviderVerdict } from '../score-provider.js'

const HASH = 'sha256:' + 'ab'.repeat(32)
const CID = 'bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q'

const entry = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: HASH,
  name: 'Example',
  evaluated: '2026-10-03',
  trustlessity: { level: 3, privacy: false },
  ...overrides
})

const bucketFile = (entries: unknown[], overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  standard: SCORE_STANDARD, subject: 'website', bucket: '4c', entries, ...overrides
})

const lookup = (entries: unknown[], overrides: Record<string, unknown> = {}): ReturnType<typeof findEvaluation> =>
  findEvaluation(bucketFile(entries, overrides), 'website', '4c', HASH)

describe('scoreIdOf', () => {
  it('files a bundle hash under itself and a CID under cid:', () => {
    expect(scoreIdOf({ kind: 'bundle-hash', value: HASH })).toBe(HASH)
    expect(scoreIdOf({ kind: 'cid', value: CID })).toBe(`cid:${CID}`)
  })

  it('refuses a value that is not in the shape the standard names', () => {
    expect(scoreIdOf({ kind: 'bundle-hash', value: 'sha256:' + 'AB'.repeat(32) })).toBeUndefined()
    expect(scoreIdOf({ kind: 'bundle-hash', value: 'ab'.repeat(32) })).toBeUndefined()
    expect(scoreIdOf({ kind: 'cid', value: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' })).toBeUndefined()
  })
})

describe('parseDescriptor', () => {
  it('reads the name, the bucket width and the optional about address', () => {
    expect(parseDescriptor({ standard: SCORE_STANDARD, name: 'P', bucketHexChars: 2 })).toEqual({ name: 'P', bucketHexChars: 2, about: undefined })
    expect(parseDescriptor({ standard: SCORE_STANDARD, name: 'P', bucketHexChars: 1, about: 'https://p.example', extra: 1 })).toEqual({ name: 'P', bucketHexChars: 1, about: 'https://p.example' })
  })

  it('refuses another standard, a missing name, and a bucket width other than 1 or 2, past which a bucket would name the site', () => {
    expect(parseDescriptor({ standard: 'orivon-web3-score/2', name: 'P', bucketHexChars: 2 })).toBeUndefined()
    expect(parseDescriptor({ standard: SCORE_STANDARD, name: '', bucketHexChars: 2 })).toBeUndefined()
    expect(parseDescriptor({ standard: SCORE_STANDARD, name: 'x'.repeat(81), bucketHexChars: 2 })).toBeUndefined()
    for (const bucketHexChars of [0, 3, 4, 2.5, '2']) {
      expect(parseDescriptor({ standard: SCORE_STANDARD, name: 'P', bucketHexChars })).toBeUndefined()
    }
    expect(parseDescriptor([])).toBeUndefined()
  })
})

describe('findEvaluation', () => {
  it('finds the entry for the identifier and reads every field', () => {
    const result = lookup([
      entry({ id: 'sha256:' + 'cd'.repeat(32), name: 'Someone else' }),
      entry({
        version: '1.0',
        summary: 'Open source.',
        operations: [{ name: 'Swap', trustlessity: { level: 5, privacy: true }, note: 'Immutable.' }],
        connections: [{ name: 'RPC', trustlessity: { level: 1 } }],
        evidence: ['https://github.com/example/example']
      })
    ])
    expect(result).toEqual({
      kind: 'found',
      evaluation: {
        id: HASH,
        name: 'Example',
        version: '1.0',
        evaluated: '2026-10-03',
        trustlessity: { level: 3, privacy: false },
        summary: 'Open source.',
        operations: [{ name: 'Swap', trustlessity: { level: 5, privacy: true }, note: 'Immutable.' }],
        connections: [{ name: 'RPC', trustlessity: { level: 1, privacy: false }, note: undefined }],
        evidence: ['https://github.com/example/example'],
        names: []
      }
    })
  })

  it('reports no score when the bucket does not list the identifier', () => {
    expect(lookup([])).toEqual({ kind: 'none' })
    expect(lookup([entry({ id: `cid:${CID}` })])).toEqual({ kind: 'none' })
  })

  it('treats a file for another standard, subject or bucket as a provider that did not answer', () => {
    expect(lookup([entry()], { standard: 'orivon-web3-score/2' }).kind).toBe('malformed')
    expect(lookup([entry()], { subject: 'operation' }).kind).toBe('malformed')
    expect(lookup([entry()], { bucket: '4d' }).kind).toBe('malformed')
    expect(lookup([entry()], { entries: {} }).kind).toBe('malformed')
    expect(findEvaluation(null, 'website', '4c', HASH).kind).toBe('malformed')
  })

  it('drops an evaluation off its scale, or claiming privacy where the scale does not allow it', () => {
    expect(lookup([entry({ trustlessity: { level: 5 } })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ trustlessity: { level: 0 } })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ trustlessity: { level: 3, privacy: true } })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ trustlessity: { level: 4, privacy: true } })]).kind).toBe('found')
    expect(lookup([entry({ operations: [{ name: 'Op', trustlessity: { level: 6 } }] })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ operations: [{ name: 'Op', trustlessity: { level: 3, privacy: true } }] })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ connections: [{ name: 'C', trustlessity: { level: 4 } }] })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ connections: [{ name: 'C', trustlessity: { level: 3, privacy: true } }] })]).kind).toBe('found')
  })

  it('drops an evaluation whose fields break the standard', () => {
    expect(lookup([entry({ name: '' })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ evaluated: '3 October 2026' })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ evaluated: '2026-13-45' })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ summary: 'x'.repeat(601) })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ version: 7 })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ evidence: Array.from({ length: 11 }, () => 'https://e.example') })])).toEqual({ kind: 'none' })
    expect(lookup([entry({ operations: Array.from({ length: 33 }, () => ({ name: 'Op', trustlessity: { level: 1 } })) })])).toEqual({ kind: 'none' })
  })
})

describe('verdictToShow', () => {
  const provider = { name: 'P', address: 'ipfs://x/score' }
  const judged = (level: number): ProviderVerdict => ({ status: 'judged', provider, evaluation: { id: HASH, name: 'E', version: undefined, evaluated: '2026-10-03', trustlessity: { level, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] } })
  const noScore: ProviderVerdict = { status: 'no-score', provider }
  const pending: ProviderVerdict = { status: 'pending', address: provider.address }
  const unreachable: ProviderVerdict = { status: 'unreachable', address: provider.address, reason: 'down' }

  it('keeps what the provider last settled while it cannot be asked', () => {
    expect(verdictToShow(pending, judged(4))).toEqual(judged(4))
    expect(verdictToShow(unreachable, judged(4))).toEqual(judged(4))
    expect(verdictToShow(unreachable, noScore)).toEqual(noScore)
  })

  it('shows an answer the provider gave now, lower or higher than the last', () => {
    expect(verdictToShow(judged(2), judged(4))).toEqual(judged(2))
    expect(verdictToShow(noScore, judged(4))).toEqual(noScore)
    expect(verdictToShow(judged(4), noScore)).toEqual(judged(4))
  })

  it('has nothing to keep for a page never answered, or a provider turned off', () => {
    expect(verdictToShow(pending, undefined)).toEqual(pending)
    expect(verdictToShow(unreachable, undefined)).toEqual(unreachable)
    expect(verdictToShow({ status: 'off' }, judged(4))).toEqual({ status: 'off' })
    expect(verdictToShow({ status: 'not-assessable', address: provider.address }, judged(4))).toEqual({ status: 'not-assessable', address: provider.address })
  })
})

describe('names', () => {
  const NAME_KEY = 'k51qzi5uqu5d' + 'a'.repeat(40) + '1b2c3d4e5f'
  const namesOf = (value: unknown, subject: 'website' | 'operation' = 'website'): readonly string[] | undefined => {
    const file = bucketFile([entry({ names: value })], { subject })
    const result = findEvaluation(file, subject, '4c', HASH)
    return result.kind === 'found' ? result.evaluation.names : undefined
  }

  it('is empty when the field is absent', () => {
    expect(namesOf(undefined)).toEqual([])
  })

  it('keeps the names it knows and drops the forms it does not, so an unknown form never hides the evaluation', () => {
    expect(namesOf(['vitalik.eth', 'Docs.IPFS.tech', `ipns://${NAME_KEY}`, 'ipns://docs.ipfs.tech'])).toEqual(['vitalik.eth', 'docs.ipfs.tech', `ipns://${NAME_KEY}`, 'ipns://docs.ipfs.tech'])
    expect(namesOf(['vitalik.eth', 'bzz://abc', 10, null, '10.0.0.1', 'localhost', 'ens:vitalik.eth'])).toEqual(['vitalik.eth'])
  })

  it('lists a name once', () => {
    expect(namesOf(['a.eth', 'A.ETH', 'a.eth'])).toEqual(['a.eth'])
  })

  it('ignores the field when it is not a list or lists more than 16 names, and still reads the evaluation', () => {
    expect(namesOf('vitalik.eth')).toEqual([])
    expect(namesOf({ 0: 'vitalik.eth' })).toEqual([])
    expect(namesOf(Array.from({ length: 17 }, (_, i) => `n${i}.eth`))).toEqual([])
    expect(namesOf(Array.from({ length: 16 }, (_, i) => `n${i}.eth`))).toHaveLength(16)
  })

  it('reads an evaluation whose names are all unknown forms', () => {
    expect(namesOf(['bzz://abc'])).toEqual([])
  })

  it('belongs to a website evaluation only, and a reserved security field is ignored', () => {
    expect(namesOf(['vitalik.eth'], 'operation')).toEqual([])
    const file = bucketFile([entry({ names: ['a.eth'], security: { level: 9 } })])
    expect(findEvaluation(file, 'website', '4c', HASH)).toMatchObject({ kind: 'found', evaluation: { names: ['a.eth'] } })
  })
})
