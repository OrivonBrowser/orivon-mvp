// What the node page counts of its reads of a block, of the providers of a content id and of the signed record of a name, for the bug report: each read when it starts, and when it ends answered or failed by the closed word of its reply.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { CodeReply } from '../../../../protocols/verifier-host/protocol.js'
import { READ_ENDINGS, READ_GROUPS, partOfPublishReport, reportKeyOf } from '../../publish-report.js'
import { ImportBook } from '../imports.js'
import type { Keeps } from '../keep.js'
import type { NamedReads } from '../named-reads.js'
import { createProvided } from '../provided.js'
import { createPublishNotes } from '../publish-notes.js'
import type { Reads } from '../read.js'

const SPACE = 'a'.repeat(43)
const CID = 'bafybeihcf4aj4uxd2b4jbficn5muluuhxsnrdx7dmc4lapadwzygbwtqky'
const KEY = 'k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s'
const context = (): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, partition: SPACE } as unknown as IntegrationCallContext)
const made = (kind: string) => (words: string): Error => Object.assign(new Error(words), { made: kind })
const failed = (failure: string): CodeReply<never> => ({ ok: false, failure, reason: 'a reason that is not counted' } as unknown as CodeReply<never>)

function rig (reply: () => unknown) {
  const notes = createPublishNotes({ kept: () => 0, held: () => false, load: () => 77 })
  const answer = async (): Promise<unknown> => reply()
  const named = { block: answer, providers: answer, nameRecord: answer } as unknown as NamedReads
  const imports = new ImportBook({ log: () => {}, error: (code, reason) => made(code)(reason) })
  const fns = createProvided({ reads: {} as Reads, keeps: {} as Keeps, imports, named, notes, refusal: made('refusal'), limit: made('limit'), unavailable: made('unavailable'), unsent: made('unsent') }).IPFS_0_3
  const asks = {
    block: async () => await fns.block!(context(), CID),
    providers: async () => await fns.providers!(context(), CID),
    nameRecord: async () => await fns.nameRecord!(context(), KEY)
  }
  const counted = (group: string): Record<string, unknown> | undefined => notes.reports().find((report) => report['read.group'] === group)
  return { notes, asks, counted }
}
const ended = async (run: () => Promise<unknown>): Promise<void> => { try { await run() } catch { /* counted */ } }

const OK = { block: { ok: true, bytes: new Uint8Array([1]) }, providers: { ok: true, providers: { count: 0, complete: true, peers: [] } }, nameRecord: { ok: true, answer: { state: 'none' } } } as const

describe('the counts of the node page\'s reads of a block, the providers of a content id and the record of a name', () => {
  for (const group of READ_GROUPS) {
    it(`counts each ${group} read when it starts, and how it ended: answered, or the closed word of its failure`, async () => {
      let next: unknown = OK[group]
      const { asks, counted } = rig(() => next)
      expect(counted(group), 'a read that was not asked takes no key').toBeUndefined()
      await ended(asks[group])
      await ended(asks[group])
      for (const failure of ['refused', 'not-found', 'limit', 'unverifiable', 'unavailable']) {
        next = failed(failure)
        await ended(asks[group])
      }
      expect(counted(group)).toEqual({ 'read.group': group, 'read.page': 77, 'read.started': 7, 'read.answered': 2, 'read.refused': 1, 'read.not-found': 1, 'read.limit': 1, 'read.unverifiable': 1, 'read.unavailable': 1 })
    })
  }

  it('counts the three kinds apart, and a failure with a word that is not a closed one as other', async () => {
    let next: unknown = failed('a word someone else chose')
    const { asks, counted } = rig(() => next)
    await ended(asks.block)
    next = OK.providers
    await ended(asks.providers)
    expect(counted('block')).toMatchObject({ 'read.started': 1, 'read.other': 1 })
    expect(counted('providers')).toMatchObject({ 'read.started': 1, 'read.answered': 1 })
    expect(counted('nameRecord')).toBeUndefined()
  })

  it('counts no kind of read that is not one of the three, and no word as an ending but the closed ones', () => {
    const notes = createPublishNotes({ kept: () => 0, held: () => false, load: () => 77 })
    notes.noteRead('someone.example' as never, 'started')
    notes.noteRead('block', 'bafy-a-content-id')
    notes.noteRead('block', 'answered')
    expect(notes.reports().filter((report) => report['read.group'] !== undefined)).toEqual([{ 'read.group': 'block', 'read.page': 77, 'read.answered': 1, 'read.other': 1 }])
  })

  it('counts a read that threw as other, and lets it throw', async () => {
    const { asks, counted } = rig(() => { throw new Error('socket') })
    await expect(asks.nameRecord()).rejects.toThrow('socket')
    expect(counted('nameRecord')).toMatchObject({ 'read.started': 1, 'read.other': 1 })
  })

  it('answers what it answered before, whether or not it counts', async () => {
    const { asks } = rig(() => OK.nameRecord)
    expect(await asks.nameRecord()).toEqual({ state: 'none' })
    const bare = createProvided({ reads: {} as Reads, keeps: {} as Keeps, imports: new ImportBook({ log: () => {}, error: made('error') }), named: { block: async () => OK.block } as unknown as NamedReads, refusal: made('refusal'), limit: made('limit'), unavailable: made('unavailable'), unsent: made('unsent') }).IPFS_0_3
    expect(await bare.block!(context(), CID)).toEqual(new Uint8Array([1]))
  })

  it('says nothing a read carried: the reports hold group words, ending words and whole counts only, each kind under a key of its own', async () => {
    const { notes, asks } = rig(() => failed('refused'))
    for (const ask of Object.values(asks)) await ended(ask)
    const reads = notes.reports().filter((report) => report['read.group'] !== undefined)
    expect(reads.map((report) => report['read.group'])).toEqual([...READ_GROUPS])
    expect(new Set(reads.map(reportKeyOf)).size).toBe(READ_GROUPS.length)
    for (const report of reads) {
      for (const [name, value] of Object.entries(report)) {
        expect(name).toMatch(/^read\.[a-zA-Z-]+$/)
        expect(typeof value).toBe(name === 'read.group' ? 'string' : 'number')
      }
      expect(JSON.stringify(report)).not.toMatch(new RegExp(`${CID}|${KEY}|a reason`))
      expect(Object.keys(report).slice(2).every((name) => (READ_ENDINGS as readonly string[]).includes(name.slice('read.'.length)))).toBe(true)
      expect(partOfPublishReport(report)).toMatchObject({ kind: 'reads', page: 77 })
    }
    expect(notes.reports().at(-1)).toHaveProperty('pub.state')
  })
})

describe('what a report of reads holds on the wire', () => {
  it('is read as the same counts, by the page that stamped them', () => {
    expect(partOfPublishReport({ 'read.group': 'providers', 'read.page': 5, 'read.started': 3, 'read.answered': 2, 'read.limit': 1 })).toEqual({ kind: 'reads', group: 'providers', endings: { started: 3, answered: 2, limit: 1 }, page: 5 })
  })

  it('is left unread when its kind of read is not one that is counted, and a count that is not a whole number above zero or an ending it does not know is left out', () => {
    expect(partOfPublishReport({ 'read.group': 'someone.example', 'read.started': 1 })).toBeUndefined()
    expect(partOfPublishReport({ 'read.group': 'block', 'read.started': 1.5, 'read.answered': -1, 'read.refused': '2', 'read.unknown': 4, 'read.limit': 0 })).toEqual({ kind: 'reads', group: 'block', endings: {}, page: undefined })
  })
})
