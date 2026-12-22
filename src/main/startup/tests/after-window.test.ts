import { afterEach, describe, expect, it, vi } from 'vitest'
import { AFTER_WINDOW_WEB_WAIT_MS, createAfterWindow } from '../after-window.js'
import { isWebContentReady, openWebContent, webContentReady } from '../web-ready.js'

const turn = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }
const turns = async (count: number): Promise<void> => { for (let i = 0; i < count; i++) await turn() }

function make (): { after: ReturnType<typeof createAfterWindow>, hold: ReturnType<typeof vi.fn>, lines: string[], done: () => Promise<boolean> } {
  const lines: string[] = []
  const hold = vi.fn()
  let clock = 0
  const after = createAfterWindow({ hold, log: (line) => { lines.push(line) }, now: () => (clock += 15) })
  const done = async (): Promise<boolean> => await Promise.race([(hold.mock.calls[0]?.[1] as Promise<void>).then(() => true), turns(10).then(() => false)])
  return { after, hold, lines, done }
}

afterEach(() => { vi.restoreAllMocks() })

describe('the steps after the first window', () => {
  it('hold web pages from the moment the list is made, named and bounded', () => {
    const { hold } = make()
    expect(hold).toHaveBeenCalledExactlyOnceWith('the steps after the first window', expect.any(Promise), AFTER_WINDOW_WEB_WAIT_MS)
  })

  it('run nothing until the window shows, then in order, each in a turn of its own and none in the turn of the call', async () => {
    const { after, done } = make()
    const log: string[] = []
    after.add('one', () => { log.push('one'); setImmediate(() => { log.push('between') }) })
    after.add('two', async () => { log.push('two') })
    await turns(3)
    expect(log).toEqual([])
    after.start()
    expect(log).toEqual([])
    expect(await done()).toBe(true)
    expect(log).toEqual(['one', 'between', 'two'])
  })

  it('log a step that throws and go on with the next, and release the pages', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { after, done } = make()
    const log: string[] = []
    after.add('broken', () => { throw new Error('no rows') })
    after.add('rejected', async () => { throw new Error('no file') })
    after.add('last', () => { log.push('last') })
    after.start()
    expect(await done()).toBe(true)
    expect(log).toEqual(['last'])
    expect(error.mock.calls.map((call) => call[0])).toEqual(['[startup] the broken step after the first window failed:', '[startup] the rejected step after the first window failed:'])
  })

  it('run once, however often the window says it showed or closed', async () => {
    const { after, done, lines } = make()
    const run = vi.fn()
    after.add('one', run)
    after.start()
    after.start()
    await done()
    after.start()
    await turns(3)
    expect(run).toHaveBeenCalledTimes(1)
    expect(lines).toHaveLength(1)
  })

  it('say in one line how many ran and how long they took, naming the slow ones', async () => {
    const lines: string[] = []
    let clock = 0
    const after = createAfterWindow({ hold: () => {}, log: (line) => { lines.push(line) }, now: () => clock })
    after.add('quick', () => { clock += 5 })
    after.add('internal pages', () => { clock += 34 })
    after.start()
    await turns(5)
    expect(lines).toEqual(['[startup] 2 steps after the first window took 39 ms (internal pages 34 ms)'])
  })

  it('keep web pages out until the last step ran, on the real gate', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    let release: () => void = () => {}
    const after = createAfterWindow({ log: () => {} })
    after.add('slow', async () => await new Promise<void>((resolve) => { release = resolve }))
    openWebContent()
    await turns(3)
    expect(isWebContentReady()).toBe(false)
    after.start()
    await turns(3)
    expect(isWebContentReady()).toBe(false)
    release()
    await webContentReady()
    expect(isWebContentReady()).toBe(true)
  })
})
