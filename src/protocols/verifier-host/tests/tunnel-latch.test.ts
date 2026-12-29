import { describe, expect, it } from 'vitest'
import { TunnelLatch, inLoad } from '../tunnel-latch.js'
import type { WebFetch } from '../egress.js'

const answering: WebFetch = async () => new Response('ok')
const refusing: WebFetch = async () => { throw new Error('the tunnel is down') }
const tick = async (ms = 0): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

/** Everything a watcher of `load` is told, in order. */
function watched (latch: TunnelLatch, load: object): { told: string[], stop: () => void } {
  const told: string[] = []
  const stop = latch.watch(load, { asked: () => { told.push('asked') }, answered: () => { told.push('answered') } })
  return { told, stop }
}

describe('TunnelLatch', () => {
  it('has answered nothing until a request through the tunnel comes back with a response', async () => {
    const latch = new TunnelLatch()
    expect(latch.hasAnswered()).toBe(false)
    await latch.watching(answering)('https://a.example/x')
    expect(latch.hasAnswered()).toBe(true)
  })

  it('waits for a first answer again once what carries the tunnel changed, by its own request and by main\'s word', async () => {
    const latch = new TunnelLatch()
    await latch.watching(answering)('https://a.example/1')
    expect(latch.hasAnswered()).toBe(true)
    latch.forget()
    expect(latch.hasAnswered()).toBe(false)
    const load = {}
    const { told } = watched(latch, load)
    await inLoad(load, async () => { await latch.carrying(async () => 'read'); await latch.watching(answering)('https://a.example/2') })
    expect(told).toEqual(['asked', 'asked', 'answered'])
    latch.forget()
    latch.answeredThrough()
    expect(latch.hasAnswered()).toBe(true)
  })

  it('tells a watcher of each request of its load while none was answered, and once of the first answer', async () => {
    const latch = new TunnelLatch()
    const load = {}
    const { told } = watched(latch, load)
    const fetch = latch.watching(answering)
    await inLoad(load, async () => { await fetch('https://a.example/1'); await fetch('https://a.example/2') })
    expect(told).toEqual(['asked', 'answered'])
  })

  it('tells the watcher of a load of a request someone else carries, and of its answer, as it does for a request it watches', () => {
    const latch = new TunnelLatch()
    const load = {}
    const other = {}
    const { told } = watched(latch, load)
    const otherTold = watched(latch, other)
    latch.leaving(load)
    expect(latch.hasAnswered()).toBe(false)
    latch.returned()
    expect(latch.hasAnswered()).toBe(true)
    expect(told).toEqual(['asked', 'answered'])
    expect(otherTold.told).toEqual(['answered'])
    latch.leaving(load)
    expect(told).toEqual(['asked', 'answered'])
  })

  it('tells only the watcher of the load a request is for, and every watcher of the first answer', async () => {
    const latch = new TunnelLatch()
    const mine = {}
    const theirs = {}
    const first = watched(latch, mine)
    const second = watched(latch, theirs)
    await inLoad(mine, async () => await latch.watching(answering)('https://a.example/1'))
    expect(first.told).toEqual(['asked', 'answered'])
    expect(second.told).toEqual(['answered'])
  })

  it('tells no watcher of a request that is no load\'s, and still counts its answer', async () => {
    const latch = new TunnelLatch()
    const { told } = watched(latch, {})
    await latch.watching(answering)('https://a.example/1')
    expect(told).toEqual(['answered'])
    expect(latch.hasAnswered()).toBe(true)
  })

  it('tells nobody of a request sent for no load, whatever load surrounds the call', async () => {
    const latch = new TunnelLatch()
    const { told } = watched(latch, {})
    await inLoad(undefined, async () => await latch.watching(refusing)('https://a.example/1').catch(() => {}))
    expect(told).toEqual([])
  })

  it('does not count a request that failed as an answer', async () => {
    const latch = new TunnelLatch()
    const load = {}
    const { told } = watched(latch, load)
    const fetch = latch.watching(refusing)
    await inLoad(load, async () => {
      await expect(fetch('https://a.example/1')).rejects.toThrow('the tunnel is down')
      await expect(fetch('https://a.example/2')).rejects.toThrow('the tunnel is down')
    })
    expect(latch.hasAnswered()).toBe(false)
    expect(told).toEqual(['asked', 'asked'])
  })

  it('counts a request to this computer as neither asked nor answered, since no tunnel carries it', async () => {
    const latch = new TunnelLatch()
    const load = {}
    const { told } = watched(latch, load)
    const fetch = latch.watching(answering)
    await inLoad(load, async () => {
      await fetch('http://127.0.0.1:5001/api/v0/block/get')
      await fetch('http://localhost:5001/x')
      await fetch('http://[::1]:5001/x')
    })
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
    const load = {}
    const { told, stop } = watched(latch, load)
    stop()
    await inLoad(load, async () => await latch.watching(answering)('https://a.example/1'))
    expect(told).toEqual([])
    expect(latch.watchers()).toBe(0)
  })

  it('is not stopped by a watcher that throws', async () => {
    const latch = new TunnelLatch()
    const load = {}
    latch.watch(load, { asked: () => { throw new Error('a watcher\'s bug') }, answered: () => { throw new Error('a watcher\'s bug') } })
    const { told } = watched(latch, load)
    await inLoad(load, async () => await latch.watching(answering)('https://a.example/1'))
    expect(told).toEqual(['asked', 'answered'])
  })

  it('tells nobody of requests once answered', async () => {
    const latch = new TunnelLatch()
    const load = {}
    const fetch = latch.watching(answering)
    await fetch('https://a.example/1')
    const { told } = watched(latch, load)
    await inLoad(load, async () => await fetch('https://a.example/2'))
    expect(told).toEqual([])
  })

  it('tells a load of a request its work sends after waiting, and tells nothing of one a timer started in it sends once the watch was let go of', async () => {
    const latch = new TunnelLatch()
    const load = {}
    const { told, stop } = watched(latch, load)
    const fetch = latch.watching(refusing)
    inLoad(load, () => {
      setTimeout(() => { void fetch('https://a.example/late').catch(() => {}) }, 10)
      void tick(1).then(async () => await fetch('https://a.example/soon').catch(() => {}))
    })
    await tick(5)
    expect(told).toEqual(['asked'])
    stop()
    await tick(20)
    expect(told).toEqual(['asked'])
  })

  it('tells a later load nothing of a request a timer sent that an earlier load started', async () => {
    const latch = new TunnelLatch()
    const fetch = latch.watching(refusing)
    inLoad({}, () => { setTimeout(() => { void fetch('https://a.example/late').catch(() => {}) }, 10) })
    const { told } = watched(latch, {})
    await tick(30)
    expect(told).toEqual([])
  })

  it('keeps the watches of one load apart from another\'s when they run at once', async () => {
    const latch = new TunnelLatch()
    const first = {}
    const second = {}
    const one = watched(latch, first)
    const two = watched(latch, second)
    const slow = latch.watching(async () => { await tick(5); return new Response('ok') })
    await Promise.all([inLoad(first, async () => await slow('https://a.example/1')), inLoad(second, async () => { await tick(1); return await latch.watching(refusing)('https://a.example/2').catch(() => {}) })])
    expect(one.told).toEqual(['asked', 'answered'])
    expect(two.told).toEqual(['asked', 'answered'])
  })

  describe('a request main carries', () => {
    it('tells the watcher of the load it is for that a request goes out while none has been answered, and hands the answer back without answering the tunnel', async () => {
      const latch = new TunnelLatch()
      const mine = {}
      const theirs = {}
      const first = watched(latch, mine)
      const second = watched(latch, theirs)
      const answer = await inLoad(mine, async () => await latch.carrying(async () => ({ bytes: 3 })))
      expect(answer).toEqual({ bytes: 3 })
      expect(first.told).toEqual(['asked'])
      expect(second.told).toEqual([])
      expect(latch.hasAnswered()).toBe(false)
    })

    it('leaves the tunnel unanswered when the call fails, and hands the failure back', async () => {
      const latch = new TunnelLatch()
      const load = {}
      const { told } = watched(latch, load)
      await expect(inLoad(load, async () => await latch.carrying(async () => { throw new Error('the tunnel is down') }))).rejects.toThrow('the tunnel is down')
      expect(told).toEqual(['asked'])
      expect(latch.hasAnswered()).toBe(false)
    })

    it('is answered by the word that a byte came back through the tunnel, once, and tells every watcher', async () => {
      const latch = new TunnelLatch()
      const mine = {}
      const theirs = {}
      const first = watched(latch, mine)
      const second = watched(latch, theirs)
      await inLoad(mine, async () => await latch.carrying(async () => 1))
      latch.answeredThrough()
      latch.answeredThrough()
      expect(first.told).toEqual(['asked', 'answered'])
      expect(second.told).toEqual(['answered'])
      expect(latch.hasAnswered()).toBe(true)
    })

    it('asks nothing once the tunnel has answered, and shares the answer with the host\'s own fetches', async () => {
      const latch = new TunnelLatch()
      const load = {}
      latch.answeredThrough()
      const { told } = watched(latch, load)
      await inLoad(load, async () => { await latch.carrying(async () => 1); await latch.watching(answering)('https://a.example/1') })
      expect(told).toEqual([])
    })

    it('is answered once by the host\'s own fetch too, and the word that follows tells nobody again', async () => {
      const latch = new TunnelLatch()
      const { told } = watched(latch, {})
      await latch.watching(answering)('https://a.example/1')
      latch.answeredThrough()
      expect(told).toEqual(['answered'])
    })
  })
})
