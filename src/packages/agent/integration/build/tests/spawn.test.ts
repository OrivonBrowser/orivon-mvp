import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILD_WORKER_PATH } from '../../declaration.js'
import { spawnBuildWorker } from '../spawn.js'

class FakeWorker {
  static made: FakeWorker[] = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  onmessageerror: (() => void) | null = null
  readonly sent: unknown[] = []
  terminated = false
  constructor (readonly url: string, readonly options: unknown) { FakeWorker.made.push(this) }
  postMessage (message: unknown): void { this.sent.push(message) }
  terminate (): void { this.terminated = true }
}

afterEach(() => { FakeWorker.made = []; vi.unstubAllGlobals() })

describe('the one worker the hidden page starts', () => {
  it('is the build worker\'s script from the agent\'s own origin, named for what it does', () => {
    vi.stubGlobal('Worker', FakeWorker)
    spawnBuildWorker()
    expect(FakeWorker.made).toHaveLength(1)
    expect(FakeWorker.made[0]?.url).toBe(BUILD_WORKER_PATH)
    expect(FakeWorker.made[0]?.options).toEqual({ name: 'orivon-agent-build' })
  })

  it('passes what the page posts to the worker, what the worker sends to the page, a failure of its script or of a message as a break, and ends it on request', () => {
    vi.stubGlobal('Worker', FakeWorker)
    const port = spawnBuildWorker()
    const heard: unknown[] = []
    let broke = 0
    port.listen((data) => { heard.push(data) }, () => { broke += 1 })
    port.post({ type: 'build', id: 1, entry: 'a.js', files: [] })
    const worker = FakeWorker.made[0]
    expect(worker?.sent).toEqual([{ type: 'build', id: 1, entry: 'a.js', files: [] }])
    worker?.onmessage?.({ data: { type: 'built', id: 1 } })
    expect(heard).toEqual([{ type: 'built', id: 1 }])
    worker?.onerror?.()
    worker?.onmessageerror?.()
    expect(broke).toBe(2)
    port.end()
    expect(worker?.terminated).toBe(true)
  })
})
