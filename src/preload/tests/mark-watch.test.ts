import { describe, expect, it } from 'vitest'
import type { MarkDraw, MarkWatchMessage } from '../../trust/mark-draw.js'
import type { Face } from '../mark-face.js'
import { createMarkWatch, MAX_TRACKED, SCAN_THROTTLE_MS } from '../mark-watch.js'
import type { MarkHost, MarkWatchEnv } from '../mark-watch.js'

class FakeHost implements MarkHost {
  constructor (public attributes: Record<string, string> = {}) {}
  getAttribute (name: string): string | null { return this.attributes[name] ?? null }
}

interface FakeFace extends Face {
  drawn: Array<{ draw: MarkDraw, size: string }>
  cleared: number
  pulses: number
  rebuilds: number
  attached: boolean
  press: () => void
}

const DRAW = (slot: number, over: Partial<MarkDraw> = {}): MarkDraw =>
  ({ slot, v: 1, mark: 'web25', warned: false, look: undefined, words: 'Web2.5: judged Level 3 by P. Press for details', result: { graded: 'web25', level: 3, provider: 'P' }, ...over })

function rig (hosts: FakeHost[] = []) {
  const sent: MarkWatchMessage[] = []
  const faces = new Map<MarkHost, FakeFace>()
  const changed: Array<[number, unknown]> = []
  const timers: Array<{ run: () => void, ms: number, live: boolean }> = []
  let observed: (() => void) | undefined
  let clock = 0
  let guards = 0
  let stopped = 0
  const env: MarkWatchEnv = {
    hosts: () => hosts,
    face: (host, press) => {
      const face: FakeFace = {
        drawn: [], cleared: 0, pulses: 0, rebuilds: 0, attached: true, press,
        intact: () => face.attached,
        rebuild: () => { face.rebuilds += 1; face.attached = true },
        draw: (draw, size) => { face.drawn.push({ draw, size }) },
        clear: () => { face.cleared += 1 },
        pulse: () => { face.pulses += 1 }
      }
      faces.set(host, face)
      return face
    },
    send: (message) => { sent.push(message) },
    changed: (index, result) => { changed.push([index, result]) },
    guard: () => { guards += 1 },
    observe: (run) => { observed = run; return () => { stopped += 1 } },
    now: () => clock,
    later: (run, ms) => {
      const timer = { run, ms, live: true }
      timers.push(timer)
      return () => { timer.live = false }
    }
  }
  const watch = createMarkWatch(env)
  return {
    watch, hosts, sent, faces, changed, timers,
    guards: () => guards, stopped: () => stopped,
    tick: (ms: number) => { clock += ms },
    fire: () => { observed?.() },
    runTimers: () => { for (const timer of timers.splice(0)) if (timer.live) timer.run() },
    subjectsSent: () => sent.flatMap((message) => message.type === 'subjects' ? message.items : [])
  }
}

describe('createMarkWatch', () => {
  it('does nothing until main turns it on, then guards the page, observes it and tells main every subject', () => {
    const a = new FakeHost({ of: 'ipfs://a' })
    const b = new FakeHost({ of: 'ipfs://b', size: 's' })
    const r = rig([a, b])
    r.fire()
    r.watch.nudge()
    expect(r.sent).toEqual([])
    expect(r.guards()).toBe(0)
    r.watch.config('d1')
    expect(r.guards()).toBe(1)
    expect(r.sent).toEqual([{ type: 'subjects', doc: 'd1', items: [{ slot: 0, v: 1, of: 'ipfs://a', size: 'm' }, { slot: 1, v: 2, of: 'ipfs://b', size: 's' }] }])
  })

  it('does not send the mark attribute, or anything else of the page\'s', () => {
    const r = rig([new FakeHost({ of: 'ipfs://a', mark: 'web3', style: 'x', onclick: 'y' })])
    r.watch.config('d1')
    expect(r.subjectsSent()).toEqual([{ slot: 0, v: 1, of: 'ipfs://a', size: 'm' }])
  })

  it('cuts a subject at one character past the bound, so main can tell it was longer', () => {
    const r = rig([new FakeHost({ of: 'x'.repeat(5000) })])
    r.watch.config('d1')
    expect(r.subjectsSent()[0]?.of).toHaveLength(2049)
  })

  it('sends subjects in messages of at most 64, and tracks no more elements than it may', () => {
    const hosts = Array.from({ length: MAX_TRACKED + 10 }, (_, index) => new FakeHost({ of: `ipfs://${String(index)}` }))
    const r = rig(hosts)
    r.watch.config('d1')
    const sizes = r.sent.map((message) => message.type === 'subjects' ? message.items.length : 0)
    expect(Math.max(...sizes)).toBe(64)
    expect(r.subjectsSent()).toHaveLength(MAX_TRACKED)
  })

  it('draws what main sends into the element, with the size the page gave, and fires the change event once for one result', () => {
    const r = rig([new FakeHost({ of: 'ipfs://a', size: 's' })])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0)])
    r.watch.draw('d1', [DRAW(0)])
    const face = r.faces.get(r.hosts[0]!)!
    expect(face.drawn.map((entry) => entry.size)).toEqual(['s', 's'])
    expect(r.changed).toEqual([[0, { graded: 'web25', level: 3, provider: 'P' }]])
    r.watch.draw('d1', [DRAW(0, { mark: 'web3', result: { graded: 'web3', level: 4, provider: 'P' } })])
    expect(r.changed).toHaveLength(2)
  })

  it('fires the change event when only warned changes, and not again for the same warned', () => {
    const r = rig([new FakeHost({ of: 'ipfs://a' })])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0)])
    r.watch.draw('d1', [DRAW(0, { warned: true, result: { graded: 'web25', level: 3, provider: 'P', warned: true } })])
    r.watch.draw('d1', [DRAW(0, { warned: true, result: { graded: 'web25', level: 3, provider: 'P', warned: true } })])
    expect(r.changed).toEqual([[0, { graded: 'web25', level: 3, provider: 'P' }], [0, { graded: 'web25', level: 3, provider: 'P', warned: true }]])
    r.watch.draw('d1', [DRAW(0)])
    expect(r.changed).toHaveLength(3)
    expect(Object.keys(r.changed[2]![1] as object)).not.toContain('warned')
  })

  it('fires no event for a draw without a result, which is what a page without the grant gets', () => {
    const r = rig([new FakeHost({ of: 'ipfs://a' })])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0, { mark: 'unscored', result: undefined })])
    expect(r.faces.get(r.hosts[0]!)?.drawn).toHaveLength(1)
    expect(r.changed).toEqual([])
  })

  it('draws nothing from a draw of another document, a slot it never gave, or a value it cannot read', () => {
    const r = rig([new FakeHost({ of: 'ipfs://a' })])
    r.watch.config('d1')
    r.watch.draw('d0', [DRAW(0)])
    r.watch.draw('d1', [DRAW(9), { slot: 0, mark: 'web9' }, 'x', null])
    expect(r.faces.get(r.hosts[0]!)?.drawn).toEqual([])
    expect(r.changed).toEqual([])
  })

  it('takes the drawing out of an element the page removed, so one put back with another subject shows nothing of the old', () => {
    const host = new FakeHost({ of: 'ipfs://a' })
    const r = rig([host])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0)])
    r.hosts.splice(0, 1)
    r.tick(SCAN_THROTTLE_MS)
    r.fire()
    r.runTimers()
    expect(r.faces.get(host)?.cleared).toBe(1)
  })

  it('clears the drawing and names the new subject when the page changes `of`, and draws again only on a new answer', () => {
    const host = new FakeHost({ of: 'ipfs://a' })
    const r = rig([host])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0)])
    host.attributes['of'] = 'ipfs://b'
    r.tick(SCAN_THROTTLE_MS)
    r.fire()
    r.runTimers()
    expect(r.faces.get(host)?.cleared).toBe(1)
    expect(r.subjectsSent().at(-1)).toEqual({ slot: 0, v: 2, of: 'ipfs://b', size: 'm' })
    r.watch.draw('d1', [DRAW(0)])
    expect(r.changed).toHaveLength(1)
    r.watch.draw('d1', [DRAW(0, { v: 2 })])
    expect(r.changed).toHaveLength(2)
  })

  it('draws a size change from the answer it holds, and asks nothing', () => {
    const host = new FakeHost({ of: 'ipfs://a' })
    const r = rig([host])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0)])
    host.attributes['size'] = 's'
    r.tick(SCAN_THROTTLE_MS)
    r.fire()
    r.runTimers()
    expect(r.subjectsSent()).toHaveLength(1)
    expect(r.faces.get(host)?.drawn.at(-1)?.size).toBe('s')
  })

  it('throttles scans: many changes in a burst cost one scan, a throttle after the last', () => {
    const host = new FakeHost({ of: 'ipfs://a' })
    const r = rig([host])
    r.watch.config('d1')
    for (let change = 0; change < 50; change += 1) r.fire()
    expect(r.timers.filter((timer) => timer.live)).toHaveLength(1)
    expect(r.timers[0]?.ms).toBe(SCAN_THROTTLE_MS)
    r.tick(SCAN_THROTTLE_MS)
    r.runTimers()
    r.fire()
    expect(r.timers.filter((timer) => timer.live)).toHaveLength(1)
  })

  it('draws a fresh span when the page took the browser\'s out of the element', () => {
    const host = new FakeHost({ of: 'ipfs://a' })
    const r = rig([host])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0)])
    const face = r.faces.get(host)!
    face.attached = false
    r.tick(SCAN_THROTTLE_MS)
    r.fire()
    r.runTimers()
    expect(face.rebuilds).toBe(1)
  })

  it('frees the place of an element the page removed, for the next one', () => {
    const a = new FakeHost({ of: 'ipfs://a' })
    const b = new FakeHost({ of: 'ipfs://b' })
    const r = rig([a, b])
    r.watch.config('d1')
    r.hosts.splice(0, 1)
    const c = new FakeHost({ of: 'ipfs://c' })
    r.hosts.push(c)
    r.tick(SCAN_THROTTLE_MS)
    r.fire()
    r.runTimers()
    expect(r.subjectsSent().at(-1)).toEqual({ slot: 0, v: 3, of: 'ipfs://c', size: 'm' })
  })

  it('tells main of a press the person made, once in a while, and of no press of an element that is gone', () => {
    const a = new FakeHost({ of: 'ipfs://a' })
    const r = rig([a])
    r.watch.config('d1')
    const face = r.faces.get(a)!
    face.press()
    face.press()
    expect(r.sent.filter((message) => message.type === 'press')).toEqual([{ type: 'press', doc: 'd1', slot: 0 }])
    r.tick(1000)
    r.hosts.splice(0, 1)
    r.tick(SCAN_THROTTLE_MS)
    r.fire()
    r.runTimers()
    face.press()
    expect(r.sent.filter((message) => message.type === 'press')).toHaveLength(1)
  })

  it('pulses the drawn elements for the document that asked, and only those', () => {
    const a = new FakeHost({ of: 'ipfs://a' })
    const b = new FakeHost({ of: 'ipfs://b' })
    const r = rig([a, b])
    r.watch.config('d1')
    r.watch.draw('d1', [DRAW(0)])
    r.watch.pulse('d0')
    r.watch.pulse('d1')
    expect(r.faces.get(a)?.pulses).toBe(1)
    expect(r.faces.get(b)?.pulses).toBe(0)
  })

  it('starts over for a new config: the old observer stops, and the new document\'s draws are the only ones heard', () => {
    const r = rig([new FakeHost({ of: 'ipfs://a' })])
    r.watch.config('d1')
    r.watch.config('d2')
    expect(r.stopped()).toBe(1)
    r.watch.draw('d1', [DRAW(0)])
    expect(r.faces.get(r.hosts[0]!)?.drawn).toEqual([])
  })

  it('does not fire the event for an element it cannot find among the page\'s', () => {
    const host = new FakeHost({ of: 'ipfs://a' })
    const r = rig([host])
    r.watch.config('d1')
    r.hosts.splice(0, 1)
    r.watch.draw('d1', [DRAW(0)])
    expect(r.changed).toEqual([])
  })

  it('does not draw a draw made for the element that had a place before onto the one that has it now', () => {
    const a = new FakeHost({ of: 'ipfs://a' })
    const r = rig([a])
    r.watch.config('d1')
    r.hosts.splice(0, 1)
    const c = new FakeHost({ of: 'ipfs://c' })
    r.hosts.push(c)
    r.tick(SCAN_THROTTLE_MS)
    r.fire()
    r.runTimers()
    r.watch.draw('d1', [DRAW(0, { v: 1 })])
    expect(r.faces.get(c)?.drawn).toEqual([])
    r.watch.draw('d1', [DRAW(0, { v: 2 })])
    expect(r.faces.get(c)?.drawn).toHaveLength(1)
  })
})
