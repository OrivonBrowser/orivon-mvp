// How the host asks main whether the word of a reader counts: a question that fails closed, so a failure never lets a read through a row.
import { getEventListeners } from 'node:events'
import { describe, expect, it } from 'vitest'
import { failingClosed } from '../reader-counts.js'

describe('failingClosed', () => {
  it('answers what main answers', async () => {
    expect(await failingClosed(async (row) => row === 'ipfs.node')('ipfs.node')).toBe(true)
    expect(await failingClosed(async () => false)('ipfs.node')).toBe(false)
  })

  it('is a word that does not count when there is no way to ask, the ask fails, or the read was stopped before the ask', async () => {
    expect(await failingClosed(undefined)('ipfs.node')).toBe(false)
    expect(await failingClosed(async () => { throw new Error('main did not answer') })('ipfs.node')).toBe(false)
    expect(await failingClosed(() => { throw new Error('no port') })('ipfs.node')).toBe(false)
    const asked: string[] = []
    const stopped = AbortSignal.abort()
    expect(await failingClosed(async (row) => { asked.push(row); return true })('ipfs.node', stopped)).toBe(false)
    expect(asked).toEqual([])
  })

  it('stops waiting for main the moment the read is stopped, and answers that the word does not count', async () => {
    const stop = new AbortController()
    let settle: (counts: boolean) => void = () => {}
    const pending = failingClosed(async () => await new Promise<boolean>((resolve) => { settle = resolve }))('ipfs.node', stop.signal)
    stop.abort(new Error('the mount ran out of time'))
    expect(await pending).toBe(false)
    // An answer main gives after that settles nothing, and a failure of the ask then is not left unhandled.
    settle(true)
  })

  it('leaves nothing listening on the read\'s signal once main has answered', async () => {
    const stop = new AbortController()
    expect(await failingClosed(async () => true)('ipfs.node', stop.signal)).toBe(true)
    expect(await failingClosed(async () => { throw new Error('no') })('ipfs.node', stop.signal)).toBe(false)
    expect(getEventListeners(stop.signal, 'abort')).toHaveLength(0)
  })
})
