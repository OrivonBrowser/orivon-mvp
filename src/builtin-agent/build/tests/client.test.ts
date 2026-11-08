import { describe, expect, it } from 'vitest'
import { createBuildClient } from '../client.js'
import type { WorkerPort } from '../client.js'
import type { BuildRequest } from '../protocol.js'

interface FakeWorker extends WorkerPort {
  readonly posted: BuildRequest[]
  ended: boolean
  /** Sends what a worker would. */
  readonly say: (data: unknown) => void
  readonly crash: () => void
}

function fake (): FakeWorker {
  let heard: (data: unknown) => void = () => {}
  let broke: () => void = () => {}
  const worker: FakeWorker = {
    posted: [],
    ended: false,
    post: (message) => { worker.posted.push(message) },
    listen: (onData, onBreak) => { heard = onData; broke = onBreak },
    end: () => { worker.ended = true },
    say: (data) => { heard(data) },
    crash: () => { broke() }
  }
  return worker
}

const built = (id: number): unknown => ({ type: 'built', id, outputs: [{ path: 'main.js', text: 'x' }], warnings: [] })

describe('the page\'s side of the build worker', () => {
  it('starts the worker at the first build, hands it the request and gives back what it built', async () => {
    const made: FakeWorker[] = []
    const client = createBuildClient(() => { const worker = fake(); made.push(worker); return worker })
    expect(made.length).toBe(0)
    const result = client.build('src/main.jsx', [{ path: 'src/main.jsx', text: 'x' }])
    await Promise.resolve()
    expect(made.length).toBe(1)
    expect(made[0]?.posted[0]).toMatchObject({ type: 'build', entry: 'src/main.jsx', files: [{ path: 'src/main.jsx', text: 'x' }] })
    made[0]?.say(built(made[0].posted[0]?.id ?? 0))
    expect(await result).toEqual({ kind: 'built', outputs: [{ path: 'main.js', text: 'x' }], warnings: [] })
  })

  it('gives back the problems of a build that failed', async () => {
    const worker = fake()
    const client = createBuildClient(() => worker)
    const result = client.build('a.js', [])
    await Promise.resolve()
    worker.say({ type: 'failed', id: worker.posted[0]?.id, problems: [{ kind: 'import', words: 'not in the set' }] })
    expect(await result).toEqual({ kind: 'failed', problems: [{ kind: 'import', words: 'not in the set' }] })
  })

  it('keeps the worker for the next build, and runs builds one after another', async () => {
    let spawned = 0
    const worker = fake()
    const client = createBuildClient(() => { spawned += 1; return worker })
    const first = client.build('a.js', [])
    const second = client.build('b.js', [])
    await Promise.resolve()
    expect(worker.posted.map((each) => each.entry)).toEqual(['a.js'])
    worker.say(built(worker.posted[0]?.id ?? 0))
    await first
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(worker.posted.map((each) => each.entry)).toEqual(['a.js', 'b.js'])
    worker.say(built(worker.posted[1]?.id ?? 0))
    expect((await second).kind).toBe('built')
    expect(spawned).toBe(1)
  })

  it('ignores a message that is not a reply, and a reply to a request that is not waiting', async () => {
    const worker = fake()
    const client = createBuildClient(() => worker)
    const result = client.build('a.js', [])
    await Promise.resolve()
    const id = worker.posted[0]?.id ?? 0
    for (const noise of [null, 7, 'built', { type: 'built' }, { type: 'built', id: id + 1, outputs: [], warnings: [] }, { type: 'built', id, outputs: 'x', warnings: [] }, { type: 'failed', id, problems: [{ kind: 'weird', words: 'x' }] }]) worker.say(noise)
    worker.say(built(id))
    expect((await result).kind).toBe('built')
  })

  it('stops a build that takes longer than the bound, ends the worker and says so', async () => {
    const workers: FakeWorker[] = []
    const client = createBuildClient(() => { const worker = fake(); workers.push(worker); return worker }, 20)
    expect(await client.build('slow.js', [])).toEqual({ kind: 'time' })
    expect(workers[0]?.ended).toBe(true)
  })

  it('starts a fresh worker for the build after one that was stopped, and ignores a late reply of the old one', async () => {
    const workers: FakeWorker[] = []
    const client = createBuildClient(() => { const worker = fake(); workers.push(worker); return worker }, 20)
    await client.build('slow.js', [])
    const next = client.build('b.js', [])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(workers.length).toBe(2)
    workers[0]?.say(built(1))
    workers[1]?.say(built(workers[1].posted[0]?.id ?? 0))
    expect((await next).kind).toBe('built')
  })

  it('says the worker broke when it fails, and starts another one for the next build', async () => {
    const workers: FakeWorker[] = []
    const client = createBuildClient(() => { const worker = fake(); workers.push(worker); return worker })
    const first = client.build('a.js', [])
    await Promise.resolve()
    workers[0]?.crash()
    expect(await first).toEqual({ kind: 'crashed' })
    expect(workers[0]?.ended).toBe(true)
    const second = client.build('b.js', [])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(workers.length).toBe(2)
    workers[1]?.say(built(workers[1].posted[0]?.id ?? 0))
    expect((await second).kind).toBe('built')
  })

  it('says the worker broke when it cannot be started', async () => {
    const client = createBuildClient(() => { throw new Error('no worker') })
    expect(await client.build('a.js', [])).toEqual({ kind: 'crashed' })
  })
})
