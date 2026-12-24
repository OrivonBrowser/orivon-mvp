// What a page's reads through the node's page do when many arrive at once: how many run, how long one waits for its turn, and what one site's reads cost another. A stand-in node answers
// each mount after 300 ms; nothing here reaches a real one.
import { describe, expect, it, vi } from 'vitest'
import { createReads, MountGate, TURN_WAIT_MS } from '../read.js'

const SITE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)
const CID = 'bafybeihcf4aj4uxd2b4jbficn5muluuhxsnrdx7dmc4lapadwzygbwtqky'
const BYTES = new Uint8Array(128 * 1024)
const ANSWER_MS = 300

/** A node whose every mount takes `ANSWER_MS`, or never ends for the paths `never` names (by the order they are asked); it counts the mounts open at once. */
function node (never: ReadonlySet<number> = new Set()) {
  let open = 0
  let peak = 0
  let asked = 0
  const mount = vi.fn(async (_cid: string, _records: unknown, signal: AbortSignal) => {
    const at = asked++
    open++
    peak = Math.max(peak, open)
    try {
      await new Promise<void>((resolve, reject) => {
        if (!never.has(at)) setTimeout(resolve, ANSWER_MS)
        signal.addEventListener('abort', () => { reject(new Error('stopped')) }, { once: true })
      })
      return { open: async () => ({ servedPath: '/', size: BYTES.length, body: (async function * () { yield BYTES })() }) }
    } finally {
      open--
    }
  })
  return { reads: createReads({ reader: { mount } as never }), peak: () => peak, asked: () => asked }
}

const get = async (reads: ReturnType<typeof node>['reads'], space: string, signal?: AbortSignal) => await reads.get(space, CID, undefined, 4 * 1024 * 1024, signal)

describe('a page\'s file reads through the node\'s page', () => {
  it('reads sixteen files of a site at once', async () => {
    const { reads, peak } = node()
    const started = Date.now()
    const answers = await Promise.all(Array.from({ length: 39 }, async () => await get(reads, SITE)))
    console.log(`39 files of 128 KB, each mount ${String(ANSWER_MS)} ms: ${String(Date.now() - started)} ms, ${String(peak())} at once`)
    expect(answers.every((answer) => answer.ok)).toBe(true)
    expect(peak()).toBe(16)
  }, 30_000)

  it('keeps reading the others when the node never answers one of them', async () => {
    const stop = new AbortController()
    const { reads } = node(new Set([0]))
    const hung = get(reads, SITE, stop.signal)
    const rest = await Promise.all(Array.from({ length: 38 }, async () => await get(reads, SITE)))
    expect(rest.every((answer) => answer.ok)).toBe(true)
    stop.abort()
    expect(await hung).toMatchObject({ ok: false, failure: 'unavailable' })
  }, 30_000)

  it('serves another site at once while one has 200 reads waiting, and refuses as limit, never begun, a read that got no turn in time', async () => {
    vi.useFakeTimers()
    try {
      const stop = new AbortController()
      const hang = new Set(Array.from({ length: 16 }, (_, at) => at))
      const { reads, asked } = node(hang)
      const waiting = Array.from({ length: 200 }, async () => await get(reads, SITE, stop.signal))
      await vi.advanceTimersByTimeAsync(0)
      expect(asked()).toBe(16)
      const other = get(reads, OTHER)
      await vi.advanceTimersByTimeAsync(ANSWER_MS)
      expect(await other).toMatchObject({ ok: true })
      await vi.advanceTimersByTimeAsync(TURN_WAIT_MS)
      const refused = await Promise.all(waiting.slice(16))
      expect(refused.every((answer) => !answer.ok && answer.failure === 'limit')).toBe(true)
      expect(asked()).toBe(17)
      stop.abort()
      await Promise.all(waiting.slice(0, 16))
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for a turn for less than the shortest deadline of the functions that wait', () => {
    expect(TURN_WAIT_MS).toBeLessThan(15_000)
  })

  it('refuses a queued read that waited out its turn and lets the next one in', async () => {
    const gate = new MountGate(1, 1, 20)
    const signal = new AbortController().signal
    let release = (): void => {}
    const first = gate.run(SITE, async () => await new Promise<void>((resolve) => { release = resolve }), signal)
    await expect(gate.run(OTHER, async () => 'never', signal)).rejects.toThrow('took too long')
    release()
    await first
    await expect(gate.run(OTHER, async () => 'ran', signal)).resolves.toBe('ran')
  })
})
