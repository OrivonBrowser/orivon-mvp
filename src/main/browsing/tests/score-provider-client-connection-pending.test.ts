import { describe, expect, it } from 'vitest'
import { bucketOf, createScoreProviderClient } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'

// An installed integration is rated by what the providers say of the content it was pinned from. Until the first lookup has ended the provider has yet to answer, which is
// not the same as having answered "nothing": a page that rests on the integration is asked about again.
const BASE = 'http://127.0.0.1:7860/score'
const DESCRIPTOR = { standard: SCORE_STANDARD, name: 'Test provider', bucketHexChars: 2 }
const ID = 'sha256:' + 'ab'.repeat(32)
const BUCKET = bucketOf(ID, 2)
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })
const rated = (level: number): Record<string, FetchedJson> => ({
  [`${BASE}/provider.json`]: ok(DESCRIPTOR),
  [`${BASE}/connection/${BUCKET}.json`]: ok({ standard: SCORE_STANDARD, subject: 'connection', bucket: BUCKET, entries: [{ id: ID, name: 'Node', evaluated: '2026-10-03', trustlessity: { level } }] })
})
const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

/** A client whose bucket files wait between `hold()` and `release()`. */
function heldClient (files: Record<string, FetchedJson>) {
  let gate: Promise<void> | undefined
  let open = (): void => {}
  const client = createScoreProviderClient({
    providerAddress: () => BASE,
    isDevEthName: () => false,
    fetchJson: async (url) => { if (gate !== undefined && !url.endsWith('provider.json')) await gate; return files[url] ?? { kind: 'missing' } },
    now: () => 0
  })
  return { client, hold: () => { gate = new Promise<void>((resolve) => { open = resolve }) }, release: () => { open(); gate = undefined } }
}

describe('connectionPending: the provider has yet to answer for the content an integration was pinned from', () => {
  it('is true while the first lookup waits, and false once it settled or found no score', async () => {
    const found = heldClient(rated(3))
    found.hold()
    const asking = found.client.connectionVerdictFor(ID)
    await flush()
    expect(found.client.connectionPending(ID)).toBe(true)
    found.release()
    await asking
    expect(found.client.connectionPending(ID)).toBe(false)
    expect(found.client.connectionSettled(ID)).toMatchObject({ status: 'judged' })

    const none = heldClient({ [`${BASE}/provider.json`]: ok(DESCRIPTOR) })
    none.hold()
    const askingNone = none.client.connectionVerdictFor(ID)
    await flush()
    expect(none.client.connectionPending(ID)).toBe(true)
    none.release()
    await askingNone
    expect(none.client.connectionPending(ID)).toBe(false)
  })

  it('is false once the provider answered that it could not be reached, since it did answer, with no answer', async () => {
    const down = heldClient({ ...rated(3), [`${BASE}/connection/${BUCKET}.json`]: { kind: 'failed', reason: 'down' } })
    down.hold()
    const asking = down.client.connectionVerdictFor(ID)
    await flush()
    expect(down.client.connectionPending(ID)).toBe(true)
    down.release()
    expect(await asking).toMatchObject({ status: 'unreachable' })
    expect(down.client.connectionPending(ID)).toBe(false)
  })

  it('is true for an identifier no lookup of a connection has begun for, whatever else was asked about it', async () => {
    const held = heldClient(rated(3))
    expect(held.client.connectionPending(ID)).toBe(true)
    await held.client.verdictFor(ID)
    await held.client.integrationVerdictFor({ kind: 'builtin', rowId: 'builtin:x' })
    expect(held.client.connectionPending(ID)).toBe(true)
  })

  it('is true again after forget, which drops what was settled and the lookup under way', async () => {
    const held = heldClient(rated(3))
    await held.client.connectionVerdictFor(ID)
    expect(held.client.connectionPending(ID)).toBe(false)
    held.client.forget()
    expect(held.client.connectionPending(ID)).toBe(true)
  })

  it('is false while a settled rating is asked for again, since that one still stands', async () => {
    const files = rated(3)
    const clock = { t: 0 }
    let hold = false
    const client = createScoreProviderClient({
      providerAddress: () => BASE,
      isDevEthName: () => false,
      fetchJson: async (url) => { if (hold && url.includes('/connection/')) await new Promise<void>(() => {}); return files[url] ?? { kind: 'missing' } },
      now: () => clock.t
    })
    await client.connectionVerdictFor(ID)
    hold = true
    clock.t = 11 * 60_000
    void client.connectionVerdictFor(ID)
    await flush()
    expect(client.connectionSettled(ID)).toMatchObject({ status: 'judged' })
    expect(client.connectionPending(ID)).toBe(false)
  })
})
