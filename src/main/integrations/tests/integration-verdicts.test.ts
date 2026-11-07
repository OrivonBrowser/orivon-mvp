import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { integrationIdOf } from '../../../trust/integration-subject.js'
import type { IntegrationIdentity } from '../../../trust/integration-subject.js'
import { integrationKnownOf, integrationWarningsOf, mixedVerdict } from '../../../trust/score-mix.js'
import type { IntegrationKnown, MixedVerdict } from '../../../trust/score-mix.js'
import type { Evaluation, ProviderVerdict } from '../../../trust/score-provider.js'
import { MAX_ROWS } from '../entry-codec.js'
import { createIntegrationVerdicts, identityOfEntry, REPORTED_VERDICTS } from '../integration-verdicts.js'
import type { IntegrationVerdictsDeps } from '../integration-verdicts.js'
import { ORIGIN, builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, seeded } from './support.js'

const HEX = 'ab'.repeat(32)
const BUNDLE = `sha256:${HEX}`
const FILE = 'cd'.repeat(32)

const evaluation = (level: number, extra: Partial<Evaluation> = {}): Evaluation => ({
  id: 'x', name: 'Quotes', version: undefined, evaluated: '2026-11-05', trustlessity: { level, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [], ...extra
})
const judged = (by: string, level: number, extra: Partial<Evaluation> = {}): ProviderVerdict => ({ status: 'judged', provider: { name: by, address: `https://${by}.example/score` }, evaluation: evaluation(level, extra) })
const noScore = (by: string): ProviderVerdict => ({ status: 'no-score', provider: { name: by, address: `https://${by}.example/score` } })
const unreachable = (by: string): ProviderVerdict => ({ status: 'unreachable', address: `https://${by}.example/score`, reason: 'down' })
const mixed = (...verdicts: ProviderVerdict[]): MixedVerdict => mixedVerdict(verdicts, true)

const web3Score: Integration = { type: 'web3-score', id: 'scores', name: 'Scores', address: 'https://scores.example/score' }
const library: Integration = { type: 'library', id: 'lib-quotes', name: 'Quotes', library: 'lib.quotes@1.0.0', module: 'lib.wasm', hash: FILE }

describe('identityOfEntry', () => {
  const grants = (...list: IntegrationGrant[]) => (principal: string): IntegrationGrant | undefined => list.find((grant) => grant.principal === principal)

  it('files a built-in by the id of its row, so it is judged like any other integration', () => {
    const [entry] = seeded(builtIn('ethfs', 'data-gathering', 'ethfs'))
    expect(identityOfEntry(entry as IntegrationEntry, grants())).toEqual({ kind: 'builtin', rowId: 'builtin:ethfs' })
  })

  it('files an installed integration by its site\'s pinned bundle and its declaration id', () => {
    const declaration = nodeDeclaration('quotes', ['QUOTES_0_1'])
    const [entry] = seeded(installed(declaration, 'QUOTES_0_1'))
    const grant = grantFor(declaration, ORIGIN, { bundleHash: BUNDLE })
    expect(identityOfEntry(entry as IntegrationEntry, grants(grant))).toEqual({ kind: 'pinned', bundleHash: BUNDLE, declarationId: 'quotes' })
  })

  it('files an integration that is only data by the hash of its declaration, and a library by its file', () => {
    const [score] = seeded(installed(web3Score, 'web3-score'))
    const [lib] = seeded(installed(library, 'library'))
    const scoreGrant = grantFor(web3Score)
    const pinnedScoreGrant = grantFor(web3Score, ORIGIN, { bundleHash: BUNDLE })
    expect(identityOfEntry(score as IntegrationEntry, grants(pinnedScoreGrant))).toEqual({ kind: 'declaration', hash: pinnedScoreGrant.declarationHash })
    const libGrant = grantFor(library, ORIGIN, { bundleHash: BUNDLE })
    expect(identityOfEntry(score as IntegrationEntry, grants(scoreGrant))).toEqual({ kind: 'declaration', hash: scoreGrant.declarationHash })
    expect(identityOfEntry(lib as IntegrationEntry, grants(libGrant))).toEqual({ kind: 'file', hash: FILE })
  })

  it('has no identity for an installed row with no record, nor for a row that gathers nothing or runs as its site', () => {
    const declaration = cryptoDeclaration('xmr')
    const [entry] = seeded(installed(declaration, 'XMR_0_1'))
    expect(identityOfEntry(entry as IntegrationEntry, grants())).toBeUndefined()
    const [placeholder] = seeded(builtIn('no-source-arw', 'data-gathering', 'arw', { placeholder: true }))
    expect(identityOfEntry(placeholder as IntegrationEntry, grants())).toBeUndefined()
  })

  it('files an extension a site carries by the hash of its file', () => {
    const entry = { ...(seeded(builtIn('x', 'extension', 'extension'))[0] as IntegrationEntry), builtIn: false, id: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop', carrier: { origin: ORIGIN, hash: FILE } }
    expect(identityOfEntry(entry, grants())).toEqual({ kind: 'file', hash: FILE })
  })
})

/** The providers, as a test steers them: each ask waits to be answered, and an answer settles what `integrationKnown` says. */
function rig (entries: readonly IntegrationEntry[], grantList: readonly IntegrationGrant[] = [], holdsBack = false) {
  const known = new Map<string, IntegrationKnown>()
  // With `holdsBack`, a lookup hides what is known of its integration until it answers, as the client does while the first provider has yet to answer.
  const pending = new Set<string>()
  // What the later providers have settled for a row whose first provider has yet to answer: the warnings they gave stand, as the client says.
  const later = new Map<string, readonly ProviderVerdict[]>()
  const asks: Array<{ identity: IntegrationIdentity, answer: (verdict: MixedVerdict | Error) => Promise<void> }> = []
  const changes: number[] = []
  let now = 1_000_000
  const scores: IntegrationVerdictsDeps['scores'] = {
    integrationKnown: (identity) => pending.has(integrationIdOf(identity) ?? '') ? undefined : known.get(integrationIdOf(identity) ?? ''),
    integrationWarnings: (identity) => integrationWarningsOf(later.get(integrationIdOf(identity) ?? '') ?? []),
    integrationFor: async (identity) => await new Promise<MixedVerdict>((resolve, reject) => {
      if (identity === undefined) throw new Error('asked about no identity')
      if (holdsBack) pending.add(integrationIdOf(identity) ?? '')
      asks.push({
        identity,
        answer: async (verdict) => {
          if (verdict instanceof Error) reject(verdict)
          else {
            const settled = integrationKnownOf([verdict.verdict])
            const id = integrationIdOf(identity) ?? ''
            pending.delete(id)
            if (settled === undefined) known.delete(id)
            else known.set(id, settled)
            resolve(verdict)
          }
          await vi.advanceTimersByTimeAsync(0)
        }
      })
    })
  }
  const verdicts = createIntegrationVerdicts({
    scores,
    entries: () => entries,
    grantOf: (principal) => grantList.find((grant) => grant.principal === principal),
    onChange: () => { changes.push(now) },
    now: () => now
  })
  return { verdicts, asks, known, later, changes, tick: (ms: number) => { now += ms } }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('reading a verdict', () => {
  const [row] = seeded(builtIn('ethfs', 'data-gathering', 'ethfs'))
  const entry = row as IntegrationEntry

  it('answers at once that it is still asking, and starts the ask without waiting for it', () => {
    const { verdicts, asks } = rig([entry])
    expect(verdicts.judgementOf(entry)).toEqual({ kind: 'none', why: 'asking' })
    expect(asks).toHaveLength(1)
    expect(asks[0]?.identity).toEqual({ kind: 'builtin', rowId: 'builtin:ethfs' })
  })

  it('asks once for a row however many times it is read while the ask is under way', () => {
    const { verdicts, asks } = rig([entry])
    for (let i = 0; i < 5; i += 1) verdicts.judgementOf(entry)
    expect(asks).toHaveLength(1)
  })

  it('gives the verdict the ask settled, with the mark, the warnings and the Security level, and announces the change once', async () => {
    const { verdicts, asks, changes } = rig([entry])
    verdicts.judgementOf(entry)
    await asks[0]?.answer(mixed(judged('Attila', 3, { mark: 'audited', warnings: [{ kind: 'malware', note: undefined }], security: { level: 2, note: undefined } })))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(1)
    expect(verdicts.judgementOf(entry)).toEqual({
      kind: 'judged',
      level: 3,
      by: 'Attila',
      address: 'https://Attila.example/score',
      mark: 'audited',
      warnings: [{ by: 'Attila', kind: 'malware' }],
      security: { by: 'Attila', level: 2, answered: 1 }
    })
  })

  it('gives the settled verdict without waiting while it asks again, and announces nothing when the answer is the same', async () => {
    const { verdicts, asks, changes } = rig([entry])
    verdicts.judgementOf(entry)
    await asks[0]?.answer(mixed(judged('Attila', 3)))
    await vi.advanceTimersByTimeAsync(150)
    expect(verdicts.judgementOf(entry)).toMatchObject({ kind: 'judged', level: 3 })
    expect(asks).toHaveLength(2)
    await asks[1]?.answer(mixed(judged('Attila', 3)))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(1)
  })

  it('announces a verdict that moved, and keeps showing the old one until it does', async () => {
    const { verdicts, asks, changes } = rig([entry])
    verdicts.judgementOf(entry)
    await asks[0]?.answer(mixed(judged('Attila', 3)))
    await vi.advanceTimersByTimeAsync(150)
    verdicts.judgementOf(entry)
    expect(verdicts.judgementOf(entry)).toMatchObject({ level: 3 })
    await asks[1]?.answer(mixed(judged('Attila', 1)))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(2)
    expect(verdicts.judgementOf(entry)).toMatchObject({ level: 1 })
  })

  it('says why there is no verdict: the providers have none, none could be reached, none is on', async () => {
    const { verdicts, asks } = rig([entry])
    const why = async (answer: MixedVerdict | Error): Promise<unknown> => {
      verdicts.judgementOf(entry)
      await asks[asks.length - 1]?.answer(answer)
      await vi.advanceTimersByTimeAsync(150)
      return (verdicts.judgementOf(entry) as { why?: string }).why
    }
    expect(await why(mixed(noScore('Attila')))).toBe('no-score')
    expect(await why(mixed(unreachable('Attila')))).toBe('no-answer')
    expect(await why(mixed(noScore('Attila'), unreachable('Kann')))).toBe('no-score')
    expect(await why(mixedVerdict([], true))).toBe('no-provider')
    expect(await why(new Error('the client broke'))).toBe('no-answer')
  })

  it('announces that a row has no score instead of leaving it asking, once', async () => {
    const { verdicts, asks, changes } = rig([entry])
    verdicts.judgementOf(entry)
    await asks[0]?.answer(mixed(noScore('Attila')))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(1)
    verdicts.judgementOf(entry)
    await asks[1]?.answer(mixed(noScore('Attila')))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(1)
  })

  it('is not rated by Orivon: with no provider that judged it, a built-in has no verdict', async () => {
    const { verdicts, asks } = rig([entry])
    verdicts.judgementOf(entry)
    await asks[0]?.answer(mixed(noScore('Attila')))
    await vi.advanceTimersByTimeAsync(150)
    expect(verdicts.judgementOf(entry)).toEqual({ kind: 'none', why: 'no-score' })
  })

  it('has no verdict for a row nothing names, and asks no one about it', () => {
    const [placeholder] = seeded(builtIn('no-source-arw', 'data-gathering', 'arw', { placeholder: true }))
    const { verdicts, asks } = rig([placeholder as IntegrationEntry])
    expect(verdicts.judgementOf(placeholder as IntegrationEntry)).toEqual({ kind: 'none', why: 'no-identity' })
    expect(asks).toEqual([])
  })

  it('announces several answers that land together as one change', async () => {
    const rows = seeded(builtIn('a', 'data-gathering', 'a'), builtIn('b', 'data-gathering', 'b'), builtIn('c', 'data-gathering', 'c')) as IntegrationEntry[]
    const { verdicts, asks, changes } = rig(rows)
    for (const each of rows) verdicts.judgementOf(each)
    for (const ask of asks) await ask.answer(mixed(judged('Attila', 2)))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(1)
  })

  it('asks four rows at once at most, the rest as those finish, so a long list is not a burst', async () => {
    const rows = seeded(...Array.from({ length: 9 }, (_, index) => builtIn(`row-${index}`, 'data-gathering', `k${index}`))) as IntegrationEntry[]
    const { verdicts, asks } = rig(rows)
    for (const each of rows) verdicts.judgementOf(each)
    expect(asks).toHaveLength(4)
    await asks[0]?.answer(mixed(noScore('Attila')))
    await asks[1]?.answer(mixed(noScore('Attila')))
    expect(asks).toHaveLength(6)
    for (const ask of asks.slice(2)) await ask.answer(mixed(noScore('Attila')))
    for (const ask of asks.slice(6)) await ask.answer(mixed(noScore('Attila')))
    expect(asks).toHaveLength(9)
  })
})

describe('a first provider that has yet to answer', () => {
  const [row] = seeded(builtIn('ethfs', 'data-gathering', 'ethfs'))
  const entry = row as IntegrationEntry
  const second = { level: 4, by: 'Kann', address: 'https://kann.example/score', warnings: [], security: null } satisfies IntegrationKnown

  it('announces the answer that brings back what a redraw in the meantime hid', async () => {
    const { verdicts, asks, known, changes } = rig([entry], [], true)
    known.set(integrationIdOf({ kind: 'builtin', rowId: 'builtin:ethfs' }) ?? '', second)
    expect(verdicts.judgementOf(entry)).toMatchObject({ kind: 'judged', by: 'Kann' })
    expect(verdicts.judgementOf(entry)).toEqual({ kind: 'none', why: 'asking' })
    await asks[0]?.answer(mixed(unreachable('Attila'), judged('Kann', 4)))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(1)
    expect(verdicts.judgementOf(entry)).toMatchObject({ kind: 'judged', level: 4, by: 'Kann' })
  })

  it('holds back the level but not a later provider\'s warning, which the first one\'s answer can only add to', async () => {
    const { verdicts, asks, later, changes } = rig([entry], [], true)
    const id = integrationIdOf({ kind: 'builtin', rowId: 'builtin:ethfs' }) ?? ''
    expect(verdicts.judgementOf(entry)).toEqual({ kind: 'none', why: 'asking' })
    later.set(id, [judged('Kann', 4, { warnings: [{ kind: 'malware', note: undefined }] })])
    expect(verdicts.judgementOf(entry)).toEqual({ kind: 'none', why: 'asking', warnings: [{ by: 'Kann', kind: 'malware' }] })
    expect(verdicts.readings()).toMatchObject([{ outcome: 'asking' }])
    await asks[0]?.answer(mixed(judged('Attila', 3), judged('Kann', 4, { warnings: [{ kind: 'malware', note: undefined }] })))
    await vi.advanceTimersByTimeAsync(150)
    expect(changes).toHaveLength(1)
    expect(verdicts.judgementOf(entry)).toMatchObject({ kind: 'judged', level: 3, by: 'Attila' })
  })

  it('announces a later provider\'s warning while the first one is still asked, with no other row to draw it', async () => {
    const { verdicts, asks, later, changes } = rig([entry], [], true)
    const id = integrationIdOf({ kind: 'builtin', rowId: 'builtin:ethfs' }) ?? ''
    expect(verdicts.judgementOf(entry)).toEqual({ kind: 'none', why: 'asking' })
    later.set(id, [judged('Kann', 4, { warnings: [{ kind: 'malware', note: undefined }] })])
    await vi.advanceTimersByTimeAsync(1200)
    expect(changes).toHaveLength(1)
    expect(asks).toHaveLength(1)
    expect(verdicts.judgementOf(entry)).toMatchObject({ kind: 'none', why: 'asking', warnings: [{ by: 'Kann', kind: 'malware' }] })
  })
})

describe('a list as long as a profile can hold', () => {
  it('finds the outcome of every row when the list is read again, so a redraw announces nothing new', async () => {
    const rows = seeded(...Array.from({ length: MAX_ROWS + 100 }, (_, index) => builtIn(`row-${index}`, 'data-gathering', `k${index}`))) as IntegrationEntry[]
    const { verdicts, asks, changes } = rig(rows)
    let answered = 0
    const settleAll = async (): Promise<void> => {
      for (const each of rows) verdicts.judgementOf(each)
      while (answered < asks.length) await asks[answered++]?.answer(mixed(noScore('Attila')))
      await vi.advanceTimersByTimeAsync(150)
    }
    await settleAll()
    const announced = changes.length
    expect(announced).toBeGreaterThan(0)
    await settleAll()
    await settleAll()
    expect(changes).toHaveLength(announced)
    expect(rows.every((each) => (verdicts.judgementOf(each) as { why?: string }).why === 'no-score')).toBe(true)
  })
})

describe('the verdicts of a report', () => {
  it('lists a built-in by its row and an installed integration by no name or site, with what it is filed under and how its ask came out', async () => {
    const declaration = nodeDeclaration('quotes', ['QUOTES_0_1'])
    const entries = seeded(builtIn('ethfs', 'data-gathering', 'ethfs'), installed(declaration, 'QUOTES_0_1'), installed(web3Score, 'web3-score'))
    const grants = [grantFor(declaration, ORIGIN, { bundleHash: BUNDLE }), grantFor(web3Score)]
    const { verdicts, asks, tick } = rig(entries, grants)
    for (const entry of entries) verdicts.judgementOf(entry)
    expect(verdicts.readings().map((reading) => reading.outcome)).toEqual(['asking', 'asking', 'asking'])
    tick(5_000)
    await asks[0]?.answer(mixed(judged('Attila', 3)))
    await asks[1]?.answer(mixed(noScore('Attila')))
    await asks[2]?.answer(mixed(unreachable('Attila')))
    expect(verdicts.readings()).toEqual([
      { row: 'installed', type: 'network-node', filedBy: 'bundle', outcome: 'no-score', at: '1970-01-01T00:16:45Z' },
      { row: 'installed', type: 'web3-score', filedBy: 'declaration', outcome: 'no-answer', at: '1970-01-01T00:16:45Z' },
      { row: 'builtin:ethfs', type: 'data-gathering', filedBy: 'builtin', outcome: 'judged', lead: 1, level: 3, at: '1970-01-01T00:16:45Z' }
    ])
    const text = JSON.stringify(verdicts.readings())
    expect(text).not.toContain(HEX)
    expect(text).not.toContain('site.example')
    expect(text).not.toContain('quotes')
    expect(text).not.toContain('Attila')
  })

  it('says which provider in the person\'s order gave the verdict shown', async () => {
    const [row] = seeded(builtIn('ethfs', 'data-gathering', 'ethfs'))
    const entry = row as IntegrationEntry
    const { verdicts, asks } = rig([entry])
    verdicts.judgementOf(entry)
    await asks[0]?.answer(mixed(noScore('Attila'), judged('Kann', 2)))
    expect(verdicts.readings()[0]).toMatchObject({ outcome: 'judged', lead: 2, level: 2 })
  })

  it('names a row nothing files, and lists a declaration with several rows once', () => {
    const declaration = nodeDeclaration('quotes', ['QUOTES_0_1', 'QUOTES_0_2'])
    const entries = seeded(installed(declaration, 'QUOTES_0_1'), installed(declaration, 'QUOTES_0_2'), builtIn('no-source-arw', 'data-gathering', 'arw', { placeholder: true }))
    const { verdicts } = rig(entries, [grantFor(declaration, ORIGIN, { bundleHash: BUNDLE })])
    expect(verdicts.readings()).toEqual([
      { row: 'installed', type: 'network-node', filedBy: 'bundle', outcome: 'asking' },
      { row: 'builtin:no-source-arw', type: 'data-gathering', filedBy: 'none', outcome: 'no-identity' }
    ])
  })

  it('lists the rows without a verdict before the rows with one', () => {
    const entries = seeded(builtIn('first', 'data-gathering', 'k1'), builtIn('second', 'data-gathering', 'k2'), builtIn('third', 'data-gathering', 'k3')) as IntegrationEntry[]
    const { verdicts, known } = rig(entries)
    known.set(integrationIdOf({ kind: 'builtin', rowId: 'builtin:first' }) ?? '', { level: 4, by: 'Attila', address: 'https://attila.example/score', warnings: [], security: null })
    expect(verdicts.readings().map((reading) => `${reading.row} ${reading.outcome}`)).toEqual(['builtin:second asking', 'builtin:third asking', 'builtin:first judged'])
  })

  it('lists no more rows than a report holds', () => {
    const entries = seeded(...Array.from({ length: REPORTED_VERDICTS + 20 }, (_, index) => builtIn(`row-${index}`, 'data-gathering', `k${index}`)))
    expect(rig(entries).verdicts.readings()).toHaveLength(REPORTED_VERDICTS)
  })
})
