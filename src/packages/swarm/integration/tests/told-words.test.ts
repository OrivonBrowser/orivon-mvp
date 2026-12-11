import { describe, expect, it, vi } from 'vitest'
import { WAITING_CONDITION_WORDS } from '../../node/import-offered.js'
import { chooseBatch } from '../../node-protocol/upload-plan.js'
import type { FailedBecause } from '../../node-protocol/upload-clock.js'
import type { Stamp } from '../../node-protocol/storage-plan.js'
import { pickBatch } from '../../publisher/batch-pick.js'
import { MAX_FEED_WRITES_PER_DAY, MAX_FEEDS_PER_CALLER } from '../../publisher/feed-limits.js'
import type { PostFailure } from '../../publisher/node-api.js'
import { OWN_NODE_BATCH_WORDS, OWN_NODE_PAGE_WORDS } from '../../publisher/own-node-page-words.js'
import { NODE_WORDS } from '../../publisher/own-node/words.js'
import * as pageWords from '../../publisher/page-words.js'
import { ARCHIVE_WORDS } from '../../publisher/staged.js'
import { asOrivonError, feedFailedWords, feedsFullWords, writesOverWords } from '../../publisher/words.js'
import * as feedWords from '../../publisher/words.js'
import { createApiPort } from '../api-port.js'
import { SWARM_API_PORT } from '../declaration.js'
import { PIN_UNAVAILABLE } from '../pin.js'
import { NO_SITE_WORDS } from '../publishing.js'

// An integration's words reach the asker, and the person who reads how the integration stands, as one line of plain text of at most 80 characters (`orivonIntegration.unavailable`, `unsent`, `limit` and
// `condition`); a longer text is cut with an ellipsis, and the end of the sentence, which says what to do, is the part that goes. So every sentence this package tells a site or shows for its node is
// short enough to be read whole.

const MOST = 80
/** Every way a post can fail: the keys of a table the compiler holds complete, so a failure added to the type is read here. */
const FAILURES = Object.keys(pageWords.FAILED_WORDS) as FailedBecause[]
/** The failures of a post and those of an upload are one list: a failure the API names and the table of words does not is a type error here. */
const ONE_LIST: [PostFailure] extends [FailedBecause] ? true : never = true

const ID = '1'.repeat(64)
const stamp = (over: Partial<Stamp> = {}): Stamp => ({ batchId: ID, usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 0, ttlSeconds: 30 * 86_400, ...over })

/** Every string an object holds, whatever its shape: a word, a table of words or a list of them. */
function wordsIn (value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value).flatMap(wordsIn)
}

/** The words a refusal of `chooseBatch` is made of, for every reason and for each owner of the node, with the largest sizes a person may read in them. */
function chosenWords (): string[] {
  const states: Array<[Partial<Stamp>, number]> = [
    [{ usable: false, propagating: true }, 1000],
    [{ utilization: 16 }, 1000],
    [{ ttlSeconds: 0 }, 1000],
    [{ usable: false, propagating: false }, 1000],
    [{}, 1_000_000_000_000_000]
  ]
  const out: string[] = []
  for (const owner of ['builtin', 'own'] as const) {
    const none = chooseBatch([], 1000, owner)
    if (!none.ok) out.push(none.words)
    for (const [over, needed] of states) {
      const choice = chooseBatch([stamp(over)], needed, owner)
      if (!choice.ok) out.push(choice.words)
    }
  }
  return out
}

describe('the words this package tells a site or shows for its node', () => {
  it('are each one line of at most 80 characters, so a site reads them whole', () => {
    const told: Array<[string, string]> = []
    const add = (from: string, words: readonly string[]): void => { for (const each of words) told.push([from, each]) }
    add('the feed words', wordsIn(feedWords))
    add('a failed feed update', FAILURES.flatMap((because) => (['builtin', 'own'] as const).map((node) => feedFailedWords(because, node))))
    add('the feed bounds', [feedsFullWords(MAX_FEEDS_PER_CALLER), writesOverWords(MAX_FEED_WRITES_PER_DAY)])
    add('a call that failed for no known reason', [asOrivonError(new Error('x')).message])
    add('a refused upload', wordsIn(pageWords))
    add('a refused upload on the node of one\'s own', wordsIn({ OWN_NODE_PAGE_WORDS, OWN_NODE_BATCH_WORDS }))
    add('a refused archive', wordsIn(ARCHIVE_WORDS))
    add('the node of one\'s own', wordsIn(NODE_WORDS))
    add('no batch takes the files', chosenWords())
    add('the node\'s other calls', [NO_SITE_WORDS, PIN_UNAVAILABLE, WAITING_CONDITION_WORDS])
    expect(ONE_LIST).toBe(true)
    expect(told.length).toBeGreaterThan(60)
    expect(told.filter(([, words]) => /[\r\n]/.test(words))).toEqual([])
    expect(told.filter(([, words]) => words.length > MOST).map(([from, words]) => `${from} (${String(words.length)}): ${words}`)).toEqual([])
  })

  it('are short when a feed call is refused for the list of the node\'s storage, for either node', async () => {
    const asked: string[] = []
    for (const kind of ['builtin', 'own'] as const) {
      for (const because of [undefined, 'unauthorized'] as const) {
        const target = { kind, node: { stamps: async () => ({ ok: false, because }) } } as unknown as Parameters<typeof pickBatch>[0]
        const failure = await pickBatch(target, () => {}, { signal: new AbortController().signal } as unknown as Parameters<typeof pickBatch>[2], 4096, () => {}).catch((error: unknown) => error)
        asked.push((failure as Error).message)
      }
    }
    expect(asked.length).toBe(4)
    expect(asked.filter((words) => words.length > MOST)).toEqual([])
  })

  it('are short when the node\'s API port cannot be held, for each reason', async () => {
    const told: string[] = []
    for (const code of ['denied', 'taken']) {
      const port = createApiPort({
        listen: async () => { throw Object.assign(new Error('refused'), { code }) },
        port: SWARM_API_PORT,
        wake: async () => {},
        condition: vi.fn((_id: string, words?: string) => { if (words !== undefined) told.push(words) })
      })
      expect(await port.hold()).toBe(false)
    }
    expect(told).toHaveLength(2)
    expect(told.filter((words) => words.length > MOST)).toEqual([])
  })
})
