// One call to a row that every caller wanting the same answer waits on: made once, stopped only when the last caller has left, and in front while any caller waiting is.
import { describe, expect, it } from 'vitest'
import type { StepReport } from '../../../resolution/progress.js'
import type { SlotClaim } from '../../../resolution/slots.js'
import { SharedRead } from '../shared-read.js'

interface Call {
  readonly signal: AbortSignal
  readonly report: StepReport | undefined
  readonly claim: SlotClaim
  readonly finish: (value: string) => void
  readonly fail: (error: Error) => void
}

function shared () {
  const calls: Call[] = []
  const settled: number[] = []
  const read = new SharedRead<string>(async (signal, report, claim) => await new Promise<string>((resolve, reject) => {
    calls.push({ signal, report, claim, finish: resolve, fail: reject })
    signal.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
  }), () => { settled.push(calls.length) })
  return { read, calls, settled }
}

describe('a read of a row shared by the callers that ask for the same answer', () => {
  it('is made once however many callers wait for it, and gives each the answer', async () => {
    const { read, calls, settled } = shared()
    const waiting = [read.join(undefined, undefined, false), read.join(undefined, undefined, true), read.join(undefined, undefined, false)]
    expect(calls).toHaveLength(1)
    calls[0]?.finish('answer')
    expect(await Promise.all(waiting)).toEqual(['answer', 'answer', 'answer'])
    expect(settled).toEqual([1])
  })

  it('gives every caller the failure of the one read', async () => {
    const { read, calls } = shared()
    const waiting = [read.join(undefined, undefined, false), read.join(undefined, undefined, false)].map(async (join) => await join.catch((error: unknown) => error))
    calls[0]?.fail(new Error('the row failed'))
    expect(await Promise.all(waiting)).toEqual([new Error('the row failed'), new Error('the row failed')])
  })

  it('lets a caller leave with its own reason and keeps the read for the others, which stops only when the last has left', async () => {
    const { read, calls } = shared()
    const first = new AbortController()
    const second = new AbortController()
    const left = read.join(first.signal, undefined, false).catch((error: unknown) => error)
    const staying = read.join(second.signal, undefined, false).catch((error: unknown) => error)
    first.abort(new Error('first went away'))
    expect(await left).toEqual(new Error('first went away'))
    expect(calls[0]?.signal.aborted).toBe(false)
    expect(read.cancelled).toBe(false)
    second.abort(new Error('second went away'))
    expect(await staying).toEqual(new Error('second went away'))
    expect(calls[0]?.signal.aborted).toBe(true)
    expect(calls[0]?.signal.reason).toEqual(new Error('second went away'))
    expect(read.cancelled).toBe(true)
  })

  it('does not stop a read whose last caller left because the read had ended', async () => {
    const { read, calls } = shared()
    const waiting = read.join(undefined, undefined, false)
    calls[0]?.finish('answer')
    await waiting
    expect(calls[0]?.signal.aborted).toBe(false)
    expect(read.cancelled).toBe(false)
  })

  it('starts nothing for a caller whose signal has already ended, and joins the read that is under way for a caller that waits on it', async () => {
    const { read, calls } = shared()
    const gone = new AbortController()
    gone.abort(new Error('already gone'))
    await expect(read.join(gone.signal, undefined, false)).rejects.toThrow('already gone')
    expect(calls).toHaveLength(0)
    const waiting = read.join(undefined, undefined, true)
    await expect(read.join(gone.signal, undefined, false)).rejects.toThrow('already gone')
    calls[0]?.finish('answer')
    expect(await waiting).toBe('answer')
  })

  it('waits for its turn in front once a caller in front waits for it, and behind again when that caller leaves', async () => {
    const { read, calls } = shared()
    const later = read.join(undefined, undefined, true)
    const claim = calls[0]?.claim as SlotClaim
    expect(claim.behind).toBe(true)
    const leaving = new AbortController()
    const front = read.join(leaving.signal, undefined, false).catch(() => undefined)
    expect(claim.behind).toBe(false)
    leaving.abort(new Error('left'))
    await front
    expect(claim.behind).toBe(true)
    const stays = read.join(undefined, undefined, false)
    expect(claim.behind).toBe(false)
    calls[0]?.finish('answer')
    await Promise.all([later, stays])
  })

  it('says every line of the read to the callers that have a report while they wait, and to no caller that left', async () => {
    const { read, calls } = shared()
    const heard: string[] = []
    const leaving = new AbortController()
    const waiting = [
      read.join(undefined, (detail) => { heard.push(`a:${detail}`) }, false),
      read.join(leaving.signal, (detail) => { heard.push(`b:${detail}`) }, false).catch(() => undefined),
      read.join(undefined, undefined, true)
    ]
    expect(calls[0]?.report).toBeDefined()
    calls[0]?.report?.('one of two blocks', 0.5)
    leaving.abort(new Error('left'))
    await waiting[1]
    calls[0]?.report?.('two of two blocks', 1)
    calls[0]?.finish('answer')
    await Promise.all(waiting)
    expect(heard).toEqual(['a:one of two blocks', 'b:one of two blocks', 'a:two of two blocks'])
  })

  it('gives the read no report when the caller that began it has none', async () => {
    const { read, calls } = shared()
    const waiting = [read.join(undefined, undefined, false), read.join(undefined, () => {}, false)]
    expect(calls[0]?.report).toBeUndefined()
    calls[0]?.finish('answer')
    await Promise.all(waiting)
  })
})
