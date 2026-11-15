import { describe, expect, it } from 'vitest'
import { createMixedScoreClient } from '../mixed-score-client.js'
import { bucketOf } from '../score-provider-client.js'
import type { FetchedJson } from '../score-provider-client.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import type { ScoreSource } from '../../../trust/score-mix.js'

// The connection of an installed integration is pending while the first provider in the person's order has yet to answer for it: what it says may overturn a later
// provider's word, so none is shown yet.
const ID = 'sha256:' + 'cd'.repeat(32)
const FIRST: ScoreSource = { id: 'https://first.example#first', name: 'First', address: 'https://first.example/score' }
const SECOND: ScoreSource = { id: 'https://second.example#second', name: 'Second', address: 'https://second.example/score' }
const ok = (body: unknown): FetchedJson => ({ kind: 'ok', body })
const ratesAt = (address: string, level: number): Record<string, FetchedJson> => ({
  [`${address}/provider.json`]: ok({ standard: SCORE_STANDARD, name: address, bucketHexChars: 2 }),
  [`${address}/connection/${bucketOf(ID, 2)}.json`]: ok({ standard: SCORE_STANDARD, subject: 'connection', bucket: bucketOf(ID, 2), entries: [{ id: ID, name: 'Node', evaluated: '2026-10-03', trustlessity: { level } }] })
})

function clientOf (files: Record<string, FetchedJson>, sources: ScoreSource[], gate: { held?: Promise<void> }) {
  return createMixedScoreClient({
    sources: () => sources,
    mixOn: () => true,
    isDevEthName: () => false,
    fetchJson: async (url) => { if (gate.held !== undefined && url.startsWith(FIRST.address) && !url.endsWith('provider.json')) await gate.held; return files[url] ?? { kind: 'missing' } },
    now: () => 0
  })
}

const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

describe('connectionPending of the mixed client', () => {
  it('follows the first provider: pending while it has not answered whatever a later one said, and not once it did', async () => {
    let open = (): void => {}
    const gate: { held?: Promise<void> } = { held: new Promise<void>((resolve) => { open = resolve }) }
    const client = clientOf({ ...ratesAt(FIRST.address, 3), ...ratesAt(SECOND.address, 2) }, [FIRST, SECOND], gate)
    const asking = client.connectionFor(ID)
    await flush()
    expect(client.connectionPending(ID)).toBe(true)
    open()
    await asking
    expect(client.connectionPending(ID)).toBe(false)
    expect(client.connectionKnown(ID)).toEqual({ level: 3, by: expect.any(String) })
  })

  it('is false when no provider is on, since nobody is being asked', () => {
    expect(clientOf({}, [], {}).connectionPending(ID)).toBe(false)
  })
})
