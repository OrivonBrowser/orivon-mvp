import { describe, expect, it } from 'vitest'
import { SCORE_STANDARD, connectionIdOf, evaluationListsNames, findEvaluation, parseDescriptor, scoreIdOf, scoreIdOfReported, verdictToShow } from '../score-provider.js'
import type { Evaluation, ProviderVerdict, ScoreSubject } from '../score-provider.js'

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

const ARW = 'abcDEF0123456789_-abcDEF0123456789_-abcDEF0'
const BTMH = '1220' + 'ab'.repeat(32)
const BTIH = '0a'.repeat(20)
const ETHFS = 'ab'.repeat(20)

describe('scoreIdOf, widened identifiers', () => {
  it('files an Arweave transaction under arw:, a torrent multihash under btmh: and an info-hash under btih:', () => {
    expect(ARW).toHaveLength(43)
    expect(scoreIdOf({ kind: 'arw', value: ARW })).toBe(`arw:${ARW}`)
    expect(scoreIdOf({ kind: 'btmh', value: BTMH })).toBe(`btmh:${BTMH}`)
    expect(scoreIdOf({ kind: 'btih', value: BTIH })).toBe(`btih:${BTIH}`)
  })

  it('files the pointer of an EthFS file under ethfs:, as 40 lower-case hexadecimal digits and nothing else', () => {
    expect(scoreIdOf({ kind: 'ethfs', value: ETHFS })).toBe(`ethfs:${ETHFS}`)
    for (const value of [ETHFS.toUpperCase(), ETHFS.slice(1), ETHFS + '0', `0x${ETHFS}`, 'g'.repeat(40), ETHFS.slice(1) + '\n']) {
      expect(scoreIdOf({ kind: 'ethfs', value })).toBeUndefined()
    }
  })

  it.each([
    ['arw', ARW.slice(1)],
    ['arw', ARW + 'a'],
    ['arw', ARW.slice(1) + '+'],
    ['arw', ARW.slice(1) + '='],
    ['arw', `arw:${ARW}`],
    ['arw', ARW.slice(1) + '\n'],
    ['btmh', BTMH.toUpperCase()],
    ['btmh', 'ab'.repeat(32)],
    ['btmh', '1114' + 'ab'.repeat(32)],
    ['btmh', BTMH.slice(1)],
    ['btmh', BTMH + '0'],
    ['btih', BTIH.toUpperCase()],
    ['btih', BTIH.slice(1)],
    ['btih', BTIH + '0'],
    ['btih', 'g'.repeat(40)],
    ['btih', ' ' + BTIH.slice(1)],
    ['btih', BTIH.slice(1) + '\n']
  ] as const)('refuses a %s value of the wrong shape (%s)', (kind, value) => {
    expect(scoreIdOf({ kind, value })).toBeUndefined()
  })

  it('files the address a protocol integration serves under address:, as the scheme, ://, and a name of lower-case letters, digits, dots and hyphens', () => {
    expect(scoreIdOf({ kind: 'address', value: 'web3://0xabc123' })).toBe('address:web3://0xabc123')
    expect(scoreIdOf({ kind: 'address', value: 'fixproto://my-site.name' })).toBe('address:fixproto://my-site.name')
    for (const value of ['web3://', 'web3:/0xabc', '://0xabc', 'Web3://0xabc', 'web3://0xABC', 'web3://0xabc/path', 'web3://0xabc?q=1', 'web3://0xabc ', 'web3://.abc', 'web3://a_b', '3web://abc', `${'a'.repeat(32)}://abc`, `web3://${'a'.repeat(64)}`, 'web3://abc-', 'web3://abc.', 'address:web3://0xabc', 'web3://0xabc\n']) {
      expect(scoreIdOf({ kind: 'address', value })).toBeUndefined()
    }
  })

  it('leaves the cid and sha256 identifiers as they were', () => {
    expect(scoreIdOf({ kind: 'bundle-hash', value: HASH })).toBe(HASH)
    expect(scoreIdOf({ kind: 'cid', value: CID })).toBe(`cid:${CID}`)
    expect(scoreIdOf({ kind: 'cid', value: ARW })).toBeUndefined()
  })
})

describe('scoreIdOfReported', () => {
  it('accepts an identity in a type a source may report', () => {
    expect(scoreIdOfReported(`arw:${ARW}`)).toBe(`arw:${ARW}`)
    expect(scoreIdOfReported(`btmh:${BTMH}`)).toBe(`btmh:${BTMH}`)
    expect(scoreIdOfReported(`btih:${BTIH}`)).toBe(`btih:${BTIH}`)
    expect(scoreIdOfReported(`ethfs:${ETHFS}`)).toBe(`ethfs:${ETHFS}`)
    expect(scoreIdOfReported(`ethfs:0x${ETHFS}`)).toBeUndefined()
  })

  it('refuses a type the core derives itself, an unknown type and text with no type', () => {
    expect(scoreIdOfReported(`cid:${CID}`)).toBeUndefined()
    expect(scoreIdOfReported(HASH)).toBeUndefined()
    expect(scoreIdOfReported(`caip2:eip155:1`)).toBeUndefined()
    expect(scoreIdOfReported(`ARW:${ARW}`)).toBeUndefined()
    expect(scoreIdOfReported(ARW)).toBeUndefined()
    expect(scoreIdOfReported('')).toBeUndefined()
    expect(scoreIdOfReported(`__proto__:${ARW}`)).toBeUndefined()
  })

  it('refuses a value that breaks its type, or smuggles a second colon', () => {
    expect(scoreIdOfReported(`arw:${ARW}:x`)).toBeUndefined()
    expect(scoreIdOfReported(`btih:${BTIH.toUpperCase()}`)).toBeUndefined()
    expect(scoreIdOfReported(`btmh:${'ab'.repeat(32)}`)).toBeUndefined()
  })
})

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

  const listsOf = (value: unknown): boolean | undefined => {
    const result = findEvaluation(bucketFile([entry({ names: value })]), 'website', '4c', HASH)
    return result.kind === 'found' ? evaluationListsNames(result.evaluation) : undefined
  }

  it('ignores a field that is not a list, and still reads the evaluation', () => {
    expect(namesOf('vitalik.eth')).toEqual([])
    expect(namesOf({ 0: 'vitalik.eth' })).toEqual([])
    expect(listsOf('vitalik.eth')).toBe(false)
    expect(listsOf({ 0: 'vitalik.eth' })).toBe(false)
  })

  it('reads a list past 16 names as listing names, none of which counts: a provider that tried to bind is never read as binding nothing', () => {
    const many = Array.from({ length: 17 }, (_, i) => `n${i}.eth`)
    expect(namesOf(many)).toEqual([])
    expect(listsOf(many)).toBe(true)
    expect(namesOf(Array.from({ length: 16 }, (_, i) => `n${i}.eth`))).toHaveLength(16)
  })

  it('reads an evaluation whose names are all unknown forms as listing names it cannot use', () => {
    expect(namesOf(['bzz://abc'])).toEqual([])
    expect(listsOf(['bzz://abc'])).toBe(true)
    expect(listsOf(['ar://abc', 10, null])).toBe(true)
  })

  it('lists no names for an absent field and an empty list', () => {
    expect(listsOf(undefined)).toBe(false)
    expect(listsOf([])).toBe(false)
  })

  it('lists names when one of them is a form it knows', () => {
    expect(listsOf(['vitalik.eth', 'bzz://abc'])).toBe(true)
  })

  it('belongs to a website evaluation only', () => {
    expect(namesOf(['vitalik.eth'], 'operation')).toEqual([])
  })
})

describe('warnings', () => {
  const warningsOf = (warnings: unknown, subject: 'website' | 'connection' = 'website'): unknown => {
    const result = findEvaluation(bucketFile([entry({ warnings })], { subject }), subject, '4c', HASH)
    return result.kind === 'found' ? result.evaluation.warnings : result.kind
  }

  it('is absent from an evaluation that gives none, and from one that gives an empty list', () => {
    expect(warningsOf(undefined)).toBeUndefined()
    expect(warningsOf([])).toBeUndefined()
  })

  it('reads each kind, with the note a provider gave it', () => {
    expect(warningsOf([{ kind: 'phishing' }, { kind: 'drainer', note: 'Asks for an unlimited approval.' }, { kind: 'malware' }, { kind: 'web2' }, { kind: 'other', note: 'See the report.' }])).toEqual([
      { kind: 'phishing', note: undefined },
      { kind: 'drainer', note: 'Asks for an unlimited approval.' },
      { kind: 'malware', note: undefined },
      { kind: 'web2', note: undefined },
      { kind: 'other', note: 'See the report.' }
    ])
  })

  it('reads a kind it does not know as other, so a kind added later never silences a warning', () => {
    expect(warningsOf([{ kind: 'scam' }])).toEqual([{ kind: 'other', note: undefined }])
  })

  it.each([
    ['a field that is not a list', { kind: 'phishing' }],
    ['more than eight', Array.from({ length: 9 }, () => ({ kind: 'phishing' }))],
    ['an entry that is not an object', ['phishing']],
    ['a kind that is not text', [{ kind: 3 }]],
    ['an entry with no kind', [{ note: 'No kind.' }]],
    ['a note that is not text', [{ kind: 'phishing', note: 4 }]],
    ['a note past 300 characters', [{ kind: 'phishing', note: 'x'.repeat(301) }]]
  ])('drops an evaluation whose warnings break the standard: %s', (_name, warnings) => {
    expect(warningsOf(warnings)).toBe('none')
  })

  it('reads eight, the most a provider may give', () => {
    expect(warningsOf(Array.from({ length: 8 }, () => ({ kind: 'phishing' })))).toHaveLength(8)
  })

  it('belongs to a website evaluation only', () => {
    expect(warningsOf([{ kind: 'phishing' }], 'connection')).toBeUndefined()
  })
})

describe('security', () => {
  const securityOf = (security: unknown, subject: 'website' | 'connection' = 'website'): unknown => {
    const result = findEvaluation(bucketFile([entry({ security })], { subject }), subject, '4c', HASH)
    return result.kind === 'found' ? result.evaluation.security : result.kind
  }

  it('is absent from an evaluation that gives none', () => {
    expect(securityOf(undefined)).toBeUndefined()
  })

  it('reads a level from 1 to 4 and the note a provider gave it', () => {
    expect(securityOf({ level: 2 })).toEqual({ level: 2, note: undefined })
    expect(securityOf({ level: 4, note: 'Audited twice.' })).toEqual({ level: 4, note: 'Audited twice.' })
    expect(securityOf({ level: 1 })).toEqual({ level: 1, note: undefined })
  })

  it.each([
    ['a level of 0', { level: 0 }],
    ['a level of 5', { level: 5 }],
    ['a level that is not whole', { level: 2.5 }],
    ['a level that is text', { level: '2' }],
    ['no level', { note: 'None.' }],
    ['a value that is not an object', 3],
    ['a note that is not text', { level: 2, note: 1 }],
    ['a note past 300 characters', { level: 2, note: 'x'.repeat(301) }]
  ])('drops an evaluation whose security breaks the standard: %s', (_name, security) => {
    expect(securityOf(security)).toBe('none')
  })

  it('belongs to a website evaluation only', () => {
    expect(securityOf({ level: 2 }, 'connection')).toBeUndefined()
  })
})

describe('connectionIdOf', () => {
  it('files an integration under the identifier its website evaluation uses: a bundle hash, or a CID under cid:', () => {
    expect(connectionIdOf(HASH)).toBe(HASH)
    expect(connectionIdOf(`cid:${CID}`)).toBe(`cid:${CID}`)
  })

  it('refuses text that names no pinned content, or names it in a shape the standard does not', () => {
    expect(connectionIdOf('')).toBeUndefined()
    expect(connectionIdOf('ab'.repeat(32))).toBeUndefined()
    expect(connectionIdOf('sha256:' + 'AB'.repeat(32))).toBeUndefined()
    expect(connectionIdOf('cid:QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')).toBeUndefined()
    expect(connectionIdOf(CID)).toBeUndefined()
    expect(connectionIdOf(`arw:${ARW}`)).toBeUndefined()
    expect(connectionIdOf('https://site.example')).toBeUndefined()
  })
})

describe('a connection bucket', () => {
  const connectionFile = (entries: unknown[], overrides: Record<string, unknown> = {}): Record<string, unknown> => bucketFile(entries, { subject: 'connection', ...overrides })
  const connectionLookup = (entries: unknown[], overrides: Record<string, unknown> = {}, id = HASH): ReturnType<typeof findEvaluation> =>
    findEvaluation(connectionFile(entries, overrides), 'connection', '4c', id)

  it('holds an evaluation of the connection of the integration pinned from the content the identifier names', () => {
    expect(connectionLookup([entry({ name: 'Bitcoin node', trustlessity: { level: 2, privacy: false } })])).toMatchObject({
      kind: 'found',
      evaluation: { id: HASH, name: 'Bitcoin node', trustlessity: { level: 2, privacy: false }, operations: [], connections: [], names: [] }
    })
    const cid = `cid:${CID}`
    expect(connectionLookup([entry({ id: cid })], {}, cid)).toMatchObject({ kind: 'found', evaluation: { id: cid } })
  })

  it('is on the connection scale: 1 to 3, privacy only at 3', () => {
    expect(connectionLookup([entry({ trustlessity: { level: 4 } })])).toEqual({ kind: 'none' })
    expect(connectionLookup([entry({ trustlessity: { level: 0 } })])).toEqual({ kind: 'none' })
    expect(connectionLookup([entry({ trustlessity: { level: 2, privacy: true } })])).toEqual({ kind: 'none' })
    expect(connectionLookup([entry({ trustlessity: { level: 3, privacy: true } })]).kind).toBe('found')
  })

  it('reads only the fields of a connection, leaving a website\'s parts, names, warnings and security unread', () => {
    const found = connectionLookup([entry({ operations: [{ name: 'Op', trustlessity: { level: 9 } }], names: ['a.eth'], warnings: [{ kind: 'phishing' }], security: { level: 9 }, integration: 'sha256:other' })])
    expect(found).toMatchObject({ kind: 'found', evaluation: { operations: [], connections: [], names: [] } })
  })

  it('has no entry for an identifier it does not list, and is not the website file of the same bucket', () => {
    expect(connectionLookup([entry({ id: `cid:${CID}` })])).toEqual({ kind: 'none' })
    expect(connectionLookup([entry()], { subject: 'website' }).kind).toBe('malformed')
    expect(findEvaluation(bucketFile([entry()]), 'connection', '4c', HASH).kind).toBe('malformed')
  })
})

describe('an integration bucket', () => {
  const ID = `integration:${'ab'.repeat(32)}#swap-quotes`
  const integrationFile = (entries: unknown[], overrides: Record<string, unknown> = {}): Record<string, unknown> => bucketFile(entries, { subject: 'integration', ...overrides })
  const integrationLookup = (entries: unknown[], overrides: Record<string, unknown> = {}, id = ID): ReturnType<typeof findEvaluation> =>
    findEvaluation(integrationFile(entries, overrides), 'integration', '4c', id)
  const evaluationOf = (fields: Record<string, unknown>): Evaluation | undefined => {
    const found = integrationLookup([entry({ id: ID, ...fields })])
    return found.kind === 'found' ? found.evaluation : undefined
  }

  it('holds an evaluation of one integration, found by its own identifier', () => {
    expect(integrationLookup([entry({ id: ID, name: 'Swap quotes' })])).toMatchObject({ kind: 'found', evaluation: { id: ID, name: 'Swap quotes', trustlessity: { level: 3, privacy: false } } })
    expect(integrationLookup([entry({ id: `integration:${'cd'.repeat(32)}#swap-quotes` })])).toEqual({ kind: 'none' })
    expect(integrationLookup([entry({ id: 'integration:builtin:ethfs' })], {}, 'integration:builtin:ethfs').kind).toBe('found')
  })

  it('is on the website scale: 1 to 4, privacy only at 4, so the level names Web2, Web2.5 or Web3 as a website\'s does', () => {
    for (const level of [1, 2, 3, 4]) expect(evaluationOf({ trustlessity: { level } })?.trustlessity.level).toBe(level)
    expect(evaluationOf({ trustlessity: { level: 5 } })).toBeUndefined()
    expect(evaluationOf({ trustlessity: { level: 0 } })).toBeUndefined()
    expect(evaluationOf({ trustlessity: { level: 3, privacy: true } })).toBeUndefined()
    expect(evaluationOf({ trustlessity: { level: 4, privacy: true } })?.trustlessity).toEqual({ level: 4, privacy: true })
  })

  it('reads warnings and the Security level, as for a website', () => {
    expect(evaluationOf({ warnings: [{ kind: 'malware', note: 'Sends keys away.' }, { kind: 'brand-new' }], security: { level: 2, note: 'Unaudited.' } })).toMatchObject({
      warnings: [{ kind: 'malware', note: 'Sends keys away.' }, { kind: 'other', note: undefined }],
      security: { level: 2, note: 'Unaudited.' }
    })
    expect(integrationLookup([entry({ id: ID, warnings: 'phishing' })])).toEqual({ kind: 'none' })
    expect(integrationLookup([entry({ id: ID, security: { level: 9 } })])).toEqual({ kind: 'none' })
  })

  it('ignores names, operations and connections: an installed integration is pinned content, not a name', () => {
    expect(evaluationOf({ names: ['a.eth'], operations: [{ name: 'Op', trustlessity: { level: 9 } }], connections: [{ name: 'RPC', trustlessity: { level: 9 } }] })).toMatchObject({ names: [], operations: [], connections: [] })
    expect(evaluationOf({ names: ['a.eth'] })).not.toHaveProperty('namesUnusable')
  })

  it('is not the file of another subject, nor read from one', () => {
    expect(findEvaluation(bucketFile([entry({ id: ID })]), 'integration', '4c', ID).kind).toBe('malformed')
    expect(findEvaluation(integrationFile([entry({ id: ID })]), 'website', '4c', ID).kind).toBe('malformed')
  })
})

describe('mark', () => {
  const markOf = (mark: unknown, subject: 'website' | 'integration' | 'connection' | 'operation' = 'website'): unknown => {
    const found = findEvaluation(bucketFile([entry({ mark })], { subject }), subject, '4c', HASH)
    return found.kind === 'found' ? found.evaluation.mark : found.kind
  }

  it('is absent from an evaluation that gives none', () => {
    expect(markOf(undefined)).toBeUndefined()
    expect(findEvaluation(bucketFile([entry()]), 'website', '4c', HASH)).not.toHaveProperty('evaluation.mark')
  })

  it('names one of the provider\'s marks, for a website or an integration', () => {
    expect(markOf('audited')).toBe('audited')
    expect(markOf('a')).toBe('a')
    expect(markOf('a' + 'b-1'.repeat(7) + 'c')).toBe('a' + 'b-1'.repeat(7) + 'c')
    expect(markOf('audited', 'integration')).toBe('audited')
  })

  it.each([
    ['capitals', 'Audited'],
    ['a leading digit', '1audited'],
    ['a leading hyphen', '-audited'],
    ['an underscore', 'au_dited'],
    ['past 24 characters', 'a'.repeat(25)],
    ['nothing', ''],
    ['a number', 3],
    ['an object', { id: 'audited' }],
    ['a list', ['audited']],
    ['null', null]
  ])('reads %s as no mark, and the verdict still stands: how a verdict is drawn is never whether it counts', (_why, mark) => {
    expect(markOf(mark)).toBeUndefined()
    expect(markOf(mark, 'integration')).toBeUndefined()
  })

  it('is not read from an operation or a connection evaluation', () => {
    expect(markOf('audited', 'connection')).toBeUndefined()
    expect(markOf('audited', 'operation')).toBeUndefined()
  })
})

describe('functions', () => {
  const OPERATION_ID = 'caip10:eip155:1:0x27264c6ae4ec65fd14c0fb55c2dc71eaa8956cb4'
  const COMMIT = { selector: '0xf14fcbc8', signature: 'commit(bytes32)', params: ['commitment'], does: 'Reserve a name for a minute', movesValue: false, grantsPower: false }
  const REGISTER = {
    selector: '0x787c7cf2', signature: 'register(string,address,address,bytes32)', params: ['label', 'owner', 'resolver', 'secret'],
    does: 'Buy {label} for {owner}', note: 'Takes DAI from the allowance.', movesValue: true, grantsPower: false
  }
  const evaluationOf = (functions: unknown, subject: ScoreSubject = 'operation', level = 3): Evaluation | undefined => {
    const id = subject === 'operation' ? OPERATION_ID : HASH
    const found = findEvaluation({ standard: SCORE_STANDARD, subject, bucket: '4c', entries: [entry({ id, trustlessity: { level }, functions })] }, subject, '4c', id)
    return found.kind === 'found' ? found.evaluation : undefined
  }

  it('is absent from an evaluation that lists none, and from one that lists an empty list', () => {
    for (const functions of [undefined, []]) {
      const evaluation = evaluationOf(functions)
      expect(evaluation).toBeDefined()
      expect(evaluation).not.toHaveProperty('functions')
      expect(evaluation).not.toHaveProperty('skippedFunctions')
    }
  })

  it('reads each function an operation evaluation lists, shape only', () => {
    expect(evaluationOf([COMMIT, REGISTER])?.functions).toEqual([COMMIT, REGISTER])
  })

  it('keeps the level of an evaluation whose functions it skips, and says what it skipped', () => {
    const evaluation = evaluationOf([COMMIT, { ...REGISTER, selector: '0xnope' }, 'nonsense'], 'operation', 4)
    expect(evaluation?.trustlessity).toEqual({ level: 4, privacy: false })
    expect(evaluation?.functions).toEqual([COMMIT])
    expect(evaluation?.skippedFunctions).toEqual(['selector-form', 'not-an-object'])
  })

  it.each([
    ['not a list', { selector: COMMIT.selector }, ['list-form']],
    ['a string', 'commit', ['list-form']],
    ['a list of 65', Array.from({ length: 65 }, () => COMMIT), ['list-too-long']]
  ])('ignores a field that is %s and keeps the evaluation', (_what, functions, skipped) => {
    const evaluation = evaluationOf(functions, 'operation', 2)
    expect(evaluation?.trustlessity.level).toBe(2)
    expect(evaluation).not.toHaveProperty('functions')
    expect(evaluation?.skippedFunctions).toEqual(skipped)
  })

  it('skips both of two functions with one selector, and still reads the evaluation', () => {
    const evaluation = evaluationOf([COMMIT, { ...COMMIT, signature: 'other(bytes32)' }, REGISTER])
    expect(evaluation?.functions).toEqual([REGISTER])
    expect(evaluation?.skippedFunctions).toEqual(['selector-repeated', 'selector-repeated'])
  })

  it('marks a function that holds a key it does not know, and does not carry the key', () => {
    const evaluation = evaluationOf([{ ...COMMIT, sendsEverywhere: true }])
    expect(evaluation?.functions).toEqual([{ ...COMMIT, unknownKey: true }])
  })

  it.each(['website', 'connection', 'integration'] as const)('is read from an operation evaluation only: a %s evaluation ignores it, skipped or not', (subject) => {
    for (const functions of [[COMMIT], [{ ...COMMIT, selector: 'x' }], 'not a list']) {
      const evaluation = evaluationOf(functions, subject)
      expect(evaluation).toBeDefined()
      expect(evaluation).not.toHaveProperty('functions')
      expect(evaluation).not.toHaveProperty('skippedFunctions')
    }
  })

  it('applies the plain-text rule every evaluation string has to a sentence and a note', () => {
    expect(evaluationOf([{ ...COMMIT, does: 'Reserve\na name' }])?.skippedFunctions).toEqual(['does-text'])
    expect(evaluationOf([{ ...COMMIT, note: 'Careful\u202e' }])?.skippedFunctions).toEqual(['note-text'])
  })
})

describe('nameCalls', () => {
  const OPERATION_ID = 'caip10:eip155:1:0x27264c6ae4ec65fd14c0fb55c2dc71eaa8956cb4'
  const CALL_A = `sha256:${'0a'.repeat(32)}`
  const CALL_B = `sha256:${'b1'.repeat(32)}`
  const COMMIT = { selector: '0xf14fcbc8', signature: 'commit(bytes32)', params: ['commitment'], does: 'Reserve a name for a minute', movesValue: false, grantsPower: false }
  const evaluationOf = (extra: Record<string, unknown>, subject: ScoreSubject = 'operation', level = 3): Evaluation | undefined => {
    const id = subject === 'operation' ? OPERATION_ID : HASH
    const found = findEvaluation({ standard: SCORE_STANDARD, subject, bucket: '4c', entries: [entry({ id, trustlessity: { level }, ...extra })] }, subject, '4c', id)
    return found.kind === 'found' ? found.evaluation : undefined
  }

  it('reads the hashes an operation evaluation lists, in the order it lists them', () => {
    expect(evaluationOf({ nameCalls: [CALL_A, CALL_B] })?.nameCalls).toEqual([CALL_A, CALL_B])
  })

  it('is absent from an evaluation that lists none, and from one that lists an empty list', () => {
    for (const nameCalls of [undefined, []]) {
      const evaluation = evaluationOf({ nameCalls })
      expect(evaluation).toBeDefined()
      expect(evaluation).not.toHaveProperty('nameCalls')
      expect(evaluation).not.toHaveProperty('skippedNameCalls')
    }
  })

  it('reads an evaluation without the key exactly as an evaluation read before the key existed', () => {
    const before = evaluationOf({ functions: [COMMIT] }, 'operation', 4)
    expect(before).toEqual({ ...evaluationOf({}, 'operation', 4), functions: [COMMIT] })
    expect(before).not.toHaveProperty('nameCalls')
  })

  it('never changes the level, the functions or what is skipped of the evaluation it sits in', () => {
    const plain = evaluationOf({ functions: [COMMIT, { ...COMMIT, selector: 'x' }] }, 'operation', 2)
    const listed = evaluationOf({ functions: [COMMIT, { ...COMMIT, selector: 'x' }], nameCalls: [CALL_A] }, 'operation', 2)
    expect(listed).toEqual({ ...plain, nameCalls: [CALL_A] })
  })

  it.each([
    ['not a list', { hash: CALL_A }, ['list-form']],
    ['a string', CALL_A, ['list-form']],
    ['null', null, ['list-form']],
    ['a list of 17', Array.from({ length: 17 }, (_, index) => `sha256:${index.toString(16).padStart(2, '0').repeat(32)}`), ['list-too-long']]
  ])('ignores a field that is %s and keeps the evaluation', (_what, nameCalls, skipped) => {
    const evaluation = evaluationOf({ nameCalls }, 'operation', 2)
    expect(evaluation?.trustlessity.level).toBe(2)
    expect(evaluation).not.toHaveProperty('nameCalls')
    expect(evaluation?.skippedNameCalls).toEqual(skipped)
  })

  it('reads a list of 16', () => {
    const sixteen = Array.from({ length: 16 }, (_, index) => `sha256:${index.toString(16).padStart(2, '0').repeat(32)}`)
    expect(evaluationOf({ nameCalls: sixteen })?.nameCalls).toEqual(sixteen)
  })

  it('skips each entry that is not `sha256:` and 64 lower-case hexadecimal digits, keeps the others, and says how many', () => {
    const bad = [CALL_A.toUpperCase(), `sha256:${'A1'.repeat(32)}`, CALL_A.slice(0, -1), `${CALL_A}0`, CALL_A.slice('sha256:'.length), `0x${'0a'.repeat(32)}`, `${CALL_A}\n`, 7, null, { hash: CALL_A }, ['a']]
    const evaluation = evaluationOf({ nameCalls: [CALL_A, ...bad, CALL_B] })
    expect(evaluation?.nameCalls).toEqual([CALL_A, CALL_B])
    expect(evaluation?.skippedNameCalls).toEqual(bad.map(() => 'entry-form'))
  })

  it('lists a hash once however often a provider repeats it', () => {
    const evaluation = evaluationOf({ nameCalls: [CALL_A, CALL_B, CALL_A] })
    expect(evaluation?.nameCalls).toEqual([CALL_A, CALL_B])
    expect(evaluation).not.toHaveProperty('skippedNameCalls')
  })

  it('keeps the evaluation whose list holds nothing it can read, and says it skipped them', () => {
    const evaluation = evaluationOf({ nameCalls: ['nonsense'] }, 'operation', 5)
    expect(evaluation?.trustlessity.level).toBe(5)
    expect(evaluation).not.toHaveProperty('nameCalls')
    expect(evaluation?.skippedNameCalls).toEqual(['entry-form'])
  })

  it.each(['website', 'connection', 'integration'] as const)('is read from an operation evaluation only: a %s evaluation ignores it, skipped or not', (subject) => {
    for (const nameCalls of [[CALL_A], ['nonsense'], 'not a list']) {
      const evaluation = evaluationOf({ nameCalls }, subject)
      expect(evaluation).toBeDefined()
      expect(evaluation).not.toHaveProperty('nameCalls')
      expect(evaluation).not.toHaveProperty('skippedNameCalls')
    }
  })

  it('is not an unknown key to the functions it sits beside: no function is marked for it', () => {
    expect(evaluationOf({ functions: [COMMIT], nameCalls: [CALL_A] })?.functions).toEqual([COMMIT])
  })
})

describe('the text a provider sends for a person to read', () => {
  const bad = ['a\u202Eb', 'a\u200Bb', 'a\nb', 'a\u0000b', 'a\u2028b', 'a\u00A0b', 'a\u{e0041}b']

  it.each(bad)('refuses %j as a provider name', (name) => {
    expect(parseDescriptor({ standard: SCORE_STANDARD, name, bucketHexChars: 2 })).toBeUndefined()
  })

  it('reads a provider name in Unicode form C', () => {
    expect(parseDescriptor({ standard: SCORE_STANDARD, name: 'Cafe\u0301', bucketHexChars: 2 })?.name).toBe('Caf\u00E9')
  })

  it.each(bad)('refuses an evaluation whose summary is %j', (summary) => {
    expect(lookup([entry({ summary })]).kind).toBe('none')
  })

  it.each(bad)('refuses an evaluation whose name is %j', (name) => {
    expect(lookup([entry({ name })]).kind).toBe('none')
  })

  it.each(bad)('refuses an evaluation with a warning note, a part note or a security note of %j', (note) => {
    expect(lookup([entry({ warnings: [{ kind: 'phishing', note }] })]).kind).toBe('none')
    expect(lookup([entry({ operations: [{ name: 'op', trustlessity: { level: 2 }, note }] })]).kind).toBe('none')
    expect(lookup([entry({ security: { level: 2, note } })]).kind).toBe('none')
  })

  it('keeps an evaluation whose text is ordinary, with punctuation and any script', () => {
    const found = lookup([entry({ name: 'Exemple: caf\u00E9 \u76D1\u7BA1', summary: 'Open source, and runs only its own code.', warnings: [{ kind: 'phishing', note: 'Asks for a seed phrase.' }] })])
    expect(found.kind).toBe('found')
  })
})
