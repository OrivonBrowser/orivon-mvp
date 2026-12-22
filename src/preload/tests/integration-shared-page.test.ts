// The page that runs hosts as Workers: it starts and ends them on main's word, and passes on only what a Worker may say of itself.

import { describe, expect, it } from 'vitest'
import { createSharedPage } from '../integration-shared-page.js'
import type { PageWorker } from '../integration-shared-page.js'
import type { PageSays } from '../../main/integration-host/shared-wire.js'

function setup () {
  const workers: Array<PageWorker & { posted: unknown[], transferred: unknown[], ended: boolean }> = []
  const reports: PageSays[] = []
  const page = createSharedPage({
    makeWorker: () => {
      const worker = { onmessage: null, onerror: null, posted: [] as unknown[], transferred: [] as unknown[], ended: false, postMessage (message: unknown, transfer: unknown[]) { this.posted.push(message); this.transferred.push(...transfer) }, terminate () { this.ended = true } }
      workers.push(worker)
      return worker
    },
    report: (message) => { reports.push(message) },
    testValueOf: (name) => name === 'orivon.x' ? { [name]: 'v' } : undefined
  })
  return { page, workers, reports }
}

const start = (id: number, packageName?: string) => ({ id, script: `/m/${String(id)}/host.js`, provides: {}, ...(packageName === undefined ? {} : { packageName }) })

describe('the page of Workers', () => {
  it('hands each Worker its script and its port, and a value of its own package alone', () => {
    const { page, workers } = setup()
    page.start(start(1, 'orivon.x'), 'port-1')
    page.start(start(2, 'orivon.y'), 'port-2')
    expect(workers[0]?.posted).toEqual([{ script: '/m/1/host.js', provides: {}, testValue: { 'orivon.x': 'v' } }])
    expect(workers[0]?.transferred).toEqual(['port-1'])
    expect(workers[1]?.posted).toEqual([{ script: '/m/2/host.js', provides: {} }])
  })

  it('reports each under its own id, once up, and drops what is no known shape', () => {
    const { page, workers, reports } = setup()
    page.start(start(1), 'p')
    for (const data of [null, 'up', { kind: 'other' }, { kind: 'console', level: 'log', message: 'x' }, { kind: 'ended' }, { kind: 'started' }, { kind: 'up', id: 99 }, { kind: 'up' }]) workers[0]?.onmessage?.({ data })
    expect(reports).toEqual([{ kind: 'started', id: 1 }, { kind: 'up', id: 1 }])
  })

  it('bounds what one Worker writes', () => {
    const { page, workers, reports } = setup()
    page.start(start(1), 'p')
    for (let index = 0; index < 100; index++) workers[0]?.onmessage?.({ data: { kind: 'console', level: 'error', message: 'x'.repeat(5_000) } })
    expect(reports.length).toBeLessThanOrEqual(22)
    expect((reports[1] as { message: string }).message.length).toBeLessThanOrEqual(2_003)
  })

  it('ends the one main names, and leaves the other', () => {
    const { page, workers, reports } = setup()
    page.start(start(1), 'p')
    page.start(start(2), 'p')
    page.end(1)
    expect([workers[0]?.ended, workers[1]?.ended]).toEqual([true, false])
    expect(reports.at(-1)).toEqual({ kind: 'ended', id: 1 })
  })

  it('says a Worker that never came up failed, and ends it; an error after it is up is the script\'s own', () => {
    const { page, workers, reports } = setup()
    page.start(start(1), 'p')
    page.start(start(2), 'p')
    workers[1]?.onmessage?.({ data: { kind: 'up' } })
    workers[0]?.onerror?.({ message: 'no script' })
    workers[1]?.onerror?.({ message: 'later' })
    expect(reports.filter((said) => said.kind !== 'started')).toEqual([{ kind: 'up', id: 2 }, { kind: 'failed', reason: 'no script', id: 1 }])
    expect([workers[0]?.ended, workers[1]?.ended]).toEqual([true, false])
  })
})
