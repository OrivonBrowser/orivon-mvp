// A body of `orivon.fetch` the page dropped unread is collected, and its read given up: the browser stops sending once the window is full, so the place the
// read holds is freed only by the page reading, cancelling or dropping it. The test's `read` stands for the isolated world, which keeps the callbacks it is
// handed for as long as the port is open: a body they reached strongly would never be collected. See main-world-fetch.ts `linkBody`.
import { getEventListeners } from 'node:events'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { LIMITS } from './main-world-socket.test-helpers.js'
import { fakeRead, pageWith, text } from './main-world-fetch.test-helpers.js'

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void

/** Forces collections and lets finalization callbacks run between them. */
async function collectGarbage (rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    collect()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const WINDOW = LIMITS.readWindowBytes

describe('orivon.fetch -- a body the page dropped unread', () => {
  it('gives its read up once the window is full and the page has dropped it', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    await (async () => { await fetch('x.example') })()
    read.data(new Uint8Array(WINDOW + 200))

    await collectGarbage()

    expect(read.cancels).toBe(1)
  })

  it('takes its listener off a signal that outlives it', async () => {
    const read = fakeRead()
    const controller = new AbortController()
    const { fetch } = pageWith(async () => read.bridge)
    await (async () => { await fetch('x.example', { signal: controller.signal }) })()
    read.data(new Uint8Array(WINDOW + 200))
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1)

    await collectGarbage()

    expect(read.cancels).toBe(1)
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })

  it('keeps a body the page still holds, however full its window, and reads on once the page takes from it', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    const response = await fetch('x.example')
    read.data(new Uint8Array(WINDOW + 200))

    await collectGarbage()

    expect(read.cancels).toBe(0)
    const reader = response.body?.getReader()
    expect((await reader?.read())?.value?.byteLength).toBe(WINDOW + 200)
    await Promise.resolve()
    expect(read.credited.reduce((a, b) => a + b, 0)).toBe(WINDOW + 200)
    read.data(text('more'))
    read.end()
    expect(new TextDecoder().decode((await reader?.read())?.value)).toBe('more')
    expect((await reader?.read())?.done).toBe(true)
    expect(read.cancels).toBe(0)
  })

  it('keeps a body being read across collections, however slowly it arrives and however full the window gets', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    const whole = (async () => await (await fetch('x.example')).text())()
    await collectGarbage()

    for (let sent = 0; sent < 4 * WINDOW; sent += 300) {
      read.data(new Uint8Array(300).fill(97))
      await collectGarbage(1)
    }
    read.end()

    expect((await whole).length).toBe(4 * WINDOW + 200)
    expect(read.cancels).toBe(0)
  })

  it('has nothing left to give up once the body ended: a later collection cancels nothing', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    await (async () => {
      const response = await fetch('x.example')
      read.data(text('done'))
      read.end()
      expect(await response.text()).toBe('done')
    })()

    await collectGarbage()

    expect(read.cancels).toBe(0)
  })
})
