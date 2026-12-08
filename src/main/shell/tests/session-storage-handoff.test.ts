import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import * as preloadSide from '../../../preload/session-storage-handoff.js'

const ipcOn = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ ipcMain: { on: ipcOn }, ipcRenderer: {} }))

const handoff = await import('../session-storage-handoff.js')

/** A top frame's web contents: it shows `url`, and says what it was sent. */
function page (url: string): { wc: EventEmitter & { send: ReturnType<typeof vi.fn>, getURL: () => string, isDestroyed: () => boolean, mainFrame: { url: string } }, frame: { url: string } } {
  const frame = { url }
  const wc = Object.assign(new EventEmitter(), { send: vi.fn(), getURL: () => url, isDestroyed: () => false, mainFrame: frame })
  return { wc, frame }
}

const sentId = (wc: { send: ReturnType<typeof vi.fn> }): number => (wc.send.mock.calls.at(-1) as [string, number])[1]

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('the names the two sides share', () => {
  it('are the same in the page\'s preload and in main', () => {
    expect(handoff.SESSION_STORAGE_READ_CHANNEL).toBe(preloadSide.SESSION_STORAGE_READ_CHANNEL)
    expect(handoff.SESSION_STORAGE_REPORT_CHANNEL).toBe(preloadSide.SESSION_STORAGE_REPORT_CHANNEL)
    expect(handoff.SESSION_STORAGE_TAKE_CHANNEL).toBe(preloadSide.SESSION_STORAGE_TAKE_CHANNEL)
    expect(handoff.SESSION_STORAGE_CARRY_FLAG).toBe(preloadSide.SESSION_STORAGE_CARRY_FLAG)
  })
})

describe('showsOriginOf', () => {
  it('is true for a page of the target\'s origin and false for any other, or none', () => {
    expect(handoff.showsOriginOf(page('https://a.example/one').wc as never, 'https://a.example/two')).toBe(true)
    expect(handoff.showsOriginOf(page('https://a.example/one').wc as never, 'https://b.example/two')).toBe(false)
    expect(handoff.showsOriginOf(page('about:blank').wc as never, 'https://a.example/')).toBe(false)
    expect(handoff.showsOriginOf(page('https://a.example/').wc as never, 'not an address')).toBe(false)
  })
})

describe('readSessionStorage', () => {
  it('asks the page, and answers with what its top frame reports for the origin', async () => {
    const { wc, frame } = page('https://a.example/one')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/two')
    expect(wc.send).toHaveBeenCalledWith(handoff.SESSION_STORAGE_READ_CHANNEL, expect.any(Number))
    handoff.takeStorageReport(wc as never, frame, { id: sentId(wc), entries: [['challenge', 'one']] })
    await expect(read).resolves.toEqual({ origin: 'https://a.example', entries: [['challenge', 'one']] })
  })

  it('brings back what the page\'s document began with and the page has since removed, beside what it holds now', async () => {
    const { wc, frame } = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    handoff.takeStorageReport(wc as never, frame, { id: sentId(wc), entries: [['made', 'x']], atStart: [['challenge', 'one'], ['made', 'old']] })
    await expect(read).resolves.toEqual({ origin: 'https://a.example', entries: [['made', 'x'], ['challenge', 'one']] })
  })

  it('carries a consumed key of a page that now holds nothing', async () => {
    const { wc, frame } = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    handoff.takeStorageReport(wc as never, frame, { id: sentId(wc), entries: [], atStart: [['challenge', 'one']] })
    await expect(read).resolves.toEqual({ origin: 'https://a.example', entries: [['challenge', 'one']] })
  })

  it('carries what the page holds now, and says so, when what its document began with is malformed or past the limit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const atStart of ['nope', [['big', 'v'.repeat(5 * 1024 * 1024 + 1)]]]) {
      const { wc, frame } = page('https://a.example/')
      const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
      handoff.takeStorageReport(wc as never, frame, { id: sentId(wc), entries: [['made', 'x']], atStart })
      await expect(read).resolves.toEqual({ origin: 'https://a.example', entries: [['made', 'x']] })
    }
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('began with'))
  })

  it('asks nothing of a page of another origin: its storage is not the target\'s', async () => {
    const { wc } = page('https://a.example/one')
    await expect(handoff.readSessionStorage(wc as never, 'https://b.example/')).resolves.toBeUndefined()
    expect(wc.send).not.toHaveBeenCalled()
  })

  it('answers undefined for a page that holds nothing', async () => {
    const { wc, frame } = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    handoff.takeStorageReport(wc as never, frame, { id: sentId(wc), entries: [] })
    await expect(read).resolves.toBeUndefined()
  })

  it('goes on without the storage when the page does not answer in time, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc } = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    await vi.advanceTimersByTimeAsync(handoff.READ_TIMEOUT_MS)
    await expect(read).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('was not read'))
  })

  it('drops a report past the limit Chromium keeps, with a line that says so, and never cuts it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc, frame } = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    handoff.takeStorageReport(wc as never, frame, { id: sentId(wc), entries: [['big', 'v'.repeat(5 * 1024 * 1024 + 1)]] })
    await expect(read).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('past the limit'))
  })

  it('drops a malformed report', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc, frame } = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    handoff.takeStorageReport(wc as never, frame, { id: sentId(wc), entries: 'nope' })
    await expect(read).resolves.toBeUndefined()
  })

  it('ignores an answer that is not from the top frame of the page asked, or is for a request not made, and goes on waiting', async () => {
    const { wc, frame } = page('https://a.example/')
    const other = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    const id = sentId(wc)
    handoff.takeStorageReport(wc as never, { url: 'https://a.example/' }, { id, entries: [['k', 'forged']] })
    handoff.takeStorageReport(other.wc as never, other.frame, { id, entries: [['k', 'forged']] })
    handoff.takeStorageReport(wc as never, frame, { id: id + 100, entries: [['k', 'forged']] })
    handoff.takeStorageReport(wc as never, frame, null)
    handoff.takeStorageReport(wc as never, frame, { id: 'x', entries: [] })
    handoff.takeStorageReport(wc as never, frame, { id, entries: [['k', 'real']] })
    await expect(read).resolves.toEqual({ origin: 'https://a.example', entries: [['k', 'real']] })
  })

  it('takes no answer from a document that is no longer of the origin asked about', async () => {
    const { wc, frame } = page('https://a.example/')
    const read = handoff.readSessionStorage(wc as never, 'https://a.example/')
    const id = sentId(wc)
    frame.url = 'https://elsewhere.example/'
    handoff.takeStorageReport(wc as never, frame, { id, entries: [['k', 'v']] })
    await expect(read).resolves.toBeUndefined()
  })

  it('answers undefined when the page cannot be sent to', async () => {
    const { wc } = page('https://a.example/')
    wc.send.mockImplementation(() => { throw new Error('gone') })
    await expect(handoff.readSessionStorage(wc as never, 'https://a.example/')).resolves.toBeUndefined()
  })
})

describe('holdSessionStorage and takeHeldStorage', () => {
  const snapshot = { origin: 'https://a.example', entries: [['challenge', 'one']] as const }

  it('gives the held entries to the top frame of the view, for the origin they were read from, once', () => {
    const { wc, frame } = page('https://a.example/')
    handoff.holdSessionStorage(wc as never, snapshot)
    expect(handoff.takeHeldStorage(wc as never, frame)).toEqual([['challenge', 'one']])
    expect(handoff.takeHeldStorage(wc as never, frame)).toBeNull()
  })

  it('gives nothing to a frame that is not the view\'s top frame, and keeps the entries for it', () => {
    const { wc, frame } = page('https://a.example/')
    handoff.holdSessionStorage(wc as never, snapshot)
    expect(handoff.takeHeldStorage(wc as never, { url: 'https://a.example/' })).toBeNull()
    expect(handoff.takeHeldStorage(wc as never, null)).toBeNull()
    expect(handoff.takeHeldStorage(wc as never, frame)).toEqual([['challenge', 'one']])
  })

  it('gives nothing to a document of another origin, and nothing to the one after it', () => {
    const { wc, frame } = page('https://other.example/')
    handoff.holdSessionStorage(wc as never, snapshot)
    expect(handoff.takeHeldStorage(wc as never, frame)).toBeNull()
    frame.url = 'https://a.example/'
    expect(handoff.takeHeldStorage(wc as never, frame)).toBeNull()
  })

  it('keeps the entries through the empty document a view starts with, for the page that follows it', () => {
    const { wc, frame } = page('')
    handoff.holdSessionStorage(wc as never, snapshot)
    expect(handoff.takeHeldStorage(wc as never, frame)).toBeNull()
    frame.url = 'about:blank'
    expect(handoff.takeHeldStorage(wc as never, frame)).toBeNull()
    frame.url = 'https://a.example/'
    expect(handoff.takeHeldStorage(wc as never, frame)).toEqual([['challenge', 'one']])
  })

  it('keeps no entries once the view\'s load has ended', () => {
    const { wc, frame } = page('https://a.example/')
    handoff.holdSessionStorage(wc as never, snapshot)
    wc.emit('did-stop-loading')
    expect(handoff.takeHeldStorage(wc as never, frame)).toBeNull()
  })
})

describe('installSessionStorageHandoff', () => {
  it('listens for the reports and answers the synchronous take with the entries held, or null, whatever goes wrong', () => {
    ipcOn.mockClear()
    handoff.installSessionStorageHandoff.install({} as never, {} as never, {} as never, {} as never)
    const channels = ipcOn.mock.calls.map((call) => call[0] as string)
    expect(channels).toEqual([handoff.SESSION_STORAGE_REPORT_CHANNEL, handoff.SESSION_STORAGE_TAKE_CHANNEL])
    const take = ipcOn.mock.calls[1]?.[1] as (event: { sender: unknown, senderFrame: unknown, returnValue?: unknown }) => void
    const { wc, frame } = page('https://a.example/')
    handoff.holdSessionStorage(wc as never, { origin: 'https://a.example', entries: [['k', 'v']] })
    const answered = { sender: wc, senderFrame: frame } as { sender: unknown, senderFrame: unknown, returnValue?: unknown }
    take(answered)
    expect(answered.returnValue).toEqual([['k', 'v']])
    const broken = { sender: null, senderFrame: frame } as { sender: unknown, senderFrame: unknown, returnValue?: unknown }
    take(broken)
    expect(broken.returnValue).toBeNull()
  })
})
