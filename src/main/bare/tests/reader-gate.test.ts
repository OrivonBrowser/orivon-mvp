import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted } from '../../../integrations/tests/fixtures.js'
import { ownRowsOf } from '../../integrations/listed-origins.js'
import { ownReaderOf, readerRefusal } from '../reader-gate.js'
import type { ReaderGateFacts } from '../reader-gate.js'
import { keyOf, originOf } from './allow-list.test-helpers.js'
import { LISTED_NAMES, OTHER_ORIGIN, OWN_ORIGIN, otherReader, ownReader, pinReadBy, rowOf } from './reader-fixtures.js'

const APP = originOf(keyOf('app'))
const OWN = ownReader()

function facts (entries: readonly IntegrationEntry[], changes: Partial<ReaderGateFacts> = {}): ReaderGateFacts {
  return {
    entries: () => entries,
    revocationOf: () => undefined,
    isOwn: (entry) => ownRowsOf(LISTED_NAMES as unknown as Parameters<typeof ownRowsOf>[0])(entry),
    servingNow: () => 'handle-now',
    readPin: async (origin) => pinReadBy(origin, rowOf(OWN_ORIGIN, entries)),
    servedLiveBy: () => undefined,
    ...changes
  }
}

/** `entries` with every row of the reader from `origin` in `state`. */
const switched = (entries: readonly IntegrationEntry[], origin: string, state: 'on' | 'off'): readonly IntegrationEntry[] =>
  entries.filter((entry) => entry.origin === origin).reduce((now, entry) => accepted(setState(now, { id: entry.id, key: entry.key }, state)), entries)

describe('ownReaderOf', () => {
  it('names the reader that serves ipns addresses while it is the one the browser carries', () => {
    expect(ownReaderOf(facts(OWN), APP)).toBe('handle-now')
  })

  it('names none while a site\'s reader serves them, while it is revoked, or while none does', () => {
    const both = otherReader(OWN)
    expect(ownReaderOf(facts(otherReader()), APP)).toBeUndefined()
    expect(ownReaderOf(facts(switched(switched(both, OWN_ORIGIN, 'off'), OTHER_ORIGIN, 'on')), APP)).toBeUndefined()
    expect(ownReaderOf(facts(OWN, { revocationOf: () => 'withdrawn' }), APP)).toBeUndefined()
    expect(ownReaderOf(facts(switched(OWN, OWN_ORIGIN, 'off')), APP)).toBeUndefined()
    expect(ownReaderOf(facts([]), APP)).toBeUndefined()
  })

  it('names none before the list of the browser\'s own packages is there', () => {
    expect(ownReaderOf(facts(OWN, { isOwn: ownRowsOf(undefined) }), APP)).toBeUndefined()
  })
})

describe('readerRefusal', () => {
  it('lets an app through whose files the browser\'s own reader read', async () => {
    expect(await readerRefusal(facts(OWN), APP, undefined)).toBeUndefined()
  })

  it('refuses files a reader a site offered read, also once the browser\'s own reader serves the address again', async () => {
    const both = otherReader(OWN)
    const pinned = { readPin: async () => pinReadBy(APP, rowOf(OTHER_ORIGIN, both)) }
    expect(await readerRefusal(facts(both, pinned), APP, undefined)).toMatchObject({ code: 'denied', message: expect.stringContaining('not read by Orivon\'s own reader') })
    expect(await readerRefusal(facts(OWN, pinned), APP, undefined)).toMatchObject({ code: 'denied' })
  })

  it('goes by who read the files, not by who serves the address now: the app is here already', async () => {
    const off = switched(OWN, OWN_ORIGIN, 'off')
    expect(await readerRefusal(facts(off), APP, undefined)).toBeUndefined()
    expect(await readerRefusal(facts(switched(otherReader(off), OTHER_ORIGIN, 'on')), APP, undefined)).toBeUndefined()
  })

  it('refuses files whose pin names no reader of a key, and a pin that is not there or cannot be read', async () => {
    expect(await readerRefusal(facts(OWN, { readPin: async () => pinReadBy(APP, undefined) }), APP, undefined)).toMatchObject({ code: 'denied' })
    expect(await readerRefusal(facts(OWN, { readPin: async () => undefined }), APP, undefined)).toMatchObject({ code: 'unavailable' })
    expect(await readerRefusal(facts(OWN, { readPin: async () => ({ schema: 2, origin: APP }) }), APP, undefined)).toMatchObject({ code: 'unavailable' })
  })

  it('refuses a page another integration served live, and lets one the browser\'s own reader served through', async () => {
    expect(await readerRefusal(facts(OWN, { servedLiveBy: () => 'handle-now' }), APP, undefined)).toBeUndefined()
    expect(await readerRefusal(facts(OWN, { servedLiveBy: () => 'handle-before' }), APP, undefined)).toMatchObject({ code: 'denied', message: expect.stringContaining('load it again') })
    expect(await readerRefusal(facts(switched(OWN, OWN_ORIGIN, 'off'), { servedLiveBy: () => 'handle-now' }), APP, undefined)).toMatchObject({ code: 'denied' })
  })
})
