import { describe, expect, it, vi } from 'vitest'
import { LIMITS } from '../../../contracts/index.js'
import { LARGE_AT_ONCE, OWN_AT_ONCE, PICKED_AT_ONCE } from '../../../shared/file-turns.js'
import { WAITING_CALL_BYTES, createFileLine, heldBytes } from '../file-calls.js'
import type { FileLine } from '../file-calls.js'

const APP = 'https://app.example'
const OTHER = 'https://other.example'
const never = new AbortController().signal
const REFUSAL = { code: 'limit', message: 'this origin is calling too frequently; wait and retry' }

/** A call that runs until `finish` is called, and says whether it has started. */
function held (line: FileLine, method = 'fs.stat', opts: { origin?: string, payload?: unknown, abandoned?: AbortSignal } = {}): { started: () => boolean, finish: () => void, done: Promise<unknown> } {
  let started = false
  let finish: () => void = () => {}
  const running = new Promise<void>((resolve) => { finish = resolve })
  const done = line.run(opts.origin ?? APP, { method, payload: opts.payload, abandoned: opts.abandoned ?? never }, async () => { started = true; await running })
  done.catch(() => {})
  return { started: () => started, finish: () => { finish() }, done }
}

const settled = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

describe('what a waiting call holds', () => {
  it('is what it costs to keep, and the strings and bytes it carries', () => {
    expect(heldBytes(undefined)).toBe(WAITING_CALL_BYTES)
    expect(heldBytes({ p: 'ab', d: new Uint8Array(10), r: true, n: 1, u: undefined })).toBe(WAITING_CALL_BYTES + 5 * 2 + 4 + 10)
  })

  it('counts the whole buffer a small view keeps alive', () => {
    expect(heldBytes({ d: new Uint8Array(new ArrayBuffer(4096), 0, 1) })).toBe(WAITING_CALL_BYTES + 2 + 4096)
  })

  it('says nothing of a payload no file call has, which is then refused instead of waiting', async () => {
    const odd = [{ d: new ArrayBuffer(8) }, { d: { deep: 'x' } }, { d: ['x'] }, { d: 1n }, new Map([['d', 'x']]), ['x'], 'x', Object.fromEntries(Array.from({ length: 17 }, (_, at) => [String(at), 1]))]
    for (const payload of odd) expect(heldBytes(payload)).toBeUndefined()
    const line = createFileLine({ ownAtOnce: 1 })
    held(line)
    await expect(line.run(APP, { method: 'fs.writeFile', payload: { d: ['x'] }, abandoned: never }, async () => 0)).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('the line of file calls', () => {
  it('together runs no more than the in-flight cap of one origin', () => {
    expect(OWN_AT_ONCE + PICKED_AT_ONCE).toBeLessThanOrEqual(LIMITS.inFlightOperations)
  })

  it('starts a call with a free turn at once, in the order asked, and the rest as turns come free', async () => {
    const line = createFileLine({ ownAtOnce: 2 })
    const calls = [held(line), held(line), held(line), held(line)]
    expect(calls.map((c) => c.started())).toEqual([true, true, false, false])
    calls[1]?.finish()
    await settled()
    expect(calls.map((c) => c.started())).toEqual([true, true, true, false])
  })

  it('refuses nothing for being many: ten thousand wait and every one runs', async () => {
    const line = createFileLine({ ownAtOnce: 1 })
    let ran = 0
    await Promise.all(Array.from({ length: 10_000 }, async () => await line.run(APP, { method: 'fs.stat', payload: { path: 'a' }, abandoned: never }, async () => { ran += 1 })))
    expect(ran).toBe(10_000)
    expect(line.size()).toBe(0)
  })

  it('refuses a call once the waiting ones hold the bytes allowed, and lets one through alone whatever its size', async () => {
    const line = createFileLine({ ownAtOnce: 1, maxWaitingBytes: 2 * WAITING_CALL_BYTES + 100 })
    held(line)
    held(line)
    held(line)
    await expect(line.run(APP, { method: 'fs.stat', payload: {}, abandoned: never }, async () => 0)).rejects.toMatchObject(REFUSAL)
    const alone = createFileLine({ ownAtOnce: 1, maxWaitingBytes: 10 })
    held(alone)
    const big = held(alone, 'fs.write', { payload: { data: new Uint8Array(1_000) } })
    expect(big.started()).toBe(false)
  })

  it('stops counting a call\'s bytes once it runs', async () => {
    const line = createFileLine({ ownAtOnce: 1, maxWaitingBytes: WAITING_CALL_BYTES })
    const first = held(line)
    const second = held(line)
    first.finish()
    await settled()
    expect(second.started()).toBe(true)
    const third = held(line)
    second.finish()
    await settled()
    expect(third.started()).toBe(true)
  })

  it('does not run a call whose caller stopped waiting, and frees its place and bytes at once', async () => {
    const line = createFileLine({ ownAtOnce: 1, maxWaitingBytes: WAITING_CALL_BYTES })
    const first = held(line)
    const gone = new AbortController()
    const second = held(line, 'fs.stat', { abandoned: gone.signal })
    gone.abort()
    await expect(second.done).rejects.toMatchObject({ code: 'timeout' })
    const third = held(line)
    first.finish()
    await settled()
    expect(second.started()).toBe(false)
    expect(third.started()).toBe(true)
  })

  it('keeps each origin apart, and a picked folder apart from the app\'s own files', () => {
    const line = createFileLine({ ownAtOnce: 1, pickedAtOnce: 1 })
    held(line, 'fs.dirReadFile')
    expect(held(line, 'fs.stat').started()).toBe(true)
    expect(held(line, 'fs.stat', { origin: OTHER }).started()).toBe(true)
  })

  it('runs listings and whole-file calls two at a time, while small calls go past them', async () => {
    const line = createFileLine()
    const large = ['fs.readdir', 'fs.readFile', 'fs.writeFile'].map((method) => held(line, method))
    expect(LARGE_AT_ONCE).toBe(2)
    expect(large.map((c) => c.started())).toEqual([true, true, false])
    expect(held(line, 'fs.stat').started()).toBe(true)
    expect(held(line, 'fs.read').started()).toBe(true)
    large[0]?.finish()
    await settled()
    expect(large[2]?.started()).toBe(true)
  })

  it('hands on the turn of a call that failed', async () => {
    const line = createFileLine({ ownAtOnce: 1 })
    const work = vi.fn(async () => { throw new Error('boom') })
    await expect(line.run(APP, { method: 'fs.stat', payload: {}, abandoned: never }, work)).rejects.toThrow('boom')
    expect(held(line).started()).toBe(true)
  })
})
