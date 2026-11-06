import { describe, expect, it } from 'vitest'
import { TunnelLatch } from '../tunnel-latch.js'
import type { WebFetch } from '../egress.js'

const answering: WebFetch = async () => new Response('ok')
const refusing: WebFetch = async () => { throw new Error('the tunnel is down') }

/** Everything a watcher is told, in order. */
function watched (latch: TunnelLatch): { told: string[], stop: () => void } {
  const told: string[] = []
  const stop = latch.watch({ asked: () => { told.push('asked') }, answered: () => { told.push('answered') } })
  return { told, stop }
}

describe('TunnelLatch', () => {
  it('has answered nothing until a request through the tunnel comes back with a response', async () => {
    const latch = new TunnelLatch()
    expect(latch.hasAnswered()).toBe(false)
    await latch.watching(answering)('https://a.example/x')
    expect(latch.hasAnswered()).toBe(true)
  })

  it('tells a watcher of each request while none was answered, and once of the first answer', async () => {
    const latch = new TunnelLatch()
    const { told } = watched(latch)
    const fetch = latch.watching(answering)
    await fetch('https://a.example/1')
    await fetch('https://a.example/2')
    expect(told).toEqual(['asked', 'answered'])
  })

  it('does not count a request that failed as an answer', async () => {
    const latch = new TunnelLatch()
    const { told } = watched(latch)
    const fetch = latch.watching(refusing)
    await expect(fetch('https://a.example/1')).rejects.toThrow('the tunnel is down')
    await expect(fetch('https://a.example/2')).rejects.toThrow('the tunnel is down')
    expect(latch.hasAnswered()).toBe(false)
    expect(told).toEqual(['asked', 'asked'])
  })

  it('counts a request to this computer as neither asked nor answered, since no tunnel carries it', async () => {
    const latch = new TunnelLatch()
    const { told } = watched(latch)
    const fetch = latch.watching(answering)
    await fetch('http://127.0.0.1:5001/api/v0/block/get')
    await fetch('http://localhost:5001/x')
    await fetch('http://[::1]:5001/x')
    expect(latch.hasAnswered()).toBe(false)
    expect(told).toEqual([])
  })

  it('returns the response it was given, and passes the request on unchanged', async () => {
    const latch = new TunnelLatch()
    const seen: Array<[string, RequestInit | undefined]> = []
    const response = new Response('body')
    const init = { method: 'POST' }
    const fetch = latch.watching(async (url, given) => { seen.push([url, given]); return response })
    expect(await fetch('https://a.example/1', init)).toBe(response)
    expect(seen).toEqual([['https://a.example/1', init]])
  })

  it('stops telling a watcher that stopped watching, and holds no watcher after', async () => {
    const latch = new TunnelLatch()
    const { told, stop } = watched(latch)
    stop()
    await latch.watching(answering)('https://a.example/1')
    expect(told).toEqual([])
    expect(latch.watchers()).toBe(0)
  })

  it('is not stopped by a watcher that throws', async () => {
    const latch = new TunnelLatch()
    latch.watch({ asked: () => { throw new Error('a watcher\'s bug') }, answered: () => { throw new Error('a watcher\'s bug') } })
    const { told } = watched(latch)
    await latch.watching(answering)('https://a.example/1')
    expect(told).toEqual(['asked', 'answered'])
  })

  it('tells nobody of requests once answered', async () => {
    const latch = new TunnelLatch()
    const fetch = latch.watching(answering)
    await fetch('https://a.example/1')
    const { told } = watched(latch)
    await fetch('https://a.example/2')
    expect(told).toEqual([])
  })
})
