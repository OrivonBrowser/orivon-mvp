import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DICTIONARY_HOST, DictionaryDownload, HELD_ADDRESS, type DictionarySession } from '../dictionary-download.js'
import { DictionaryMoment, QUIET_MS, type WatchedTab } from '../dictionary-moment.js'

function session (languages: string[] = ['en-US']) {
  const events = new EventEmitter()
  const state = { languages, url: '', looked: 0 }
  return {
    events,
    state,
    getSpellCheckerLanguages: () => [...state.languages],
    setSpellCheckerLanguages: (next: string[]) => { state.languages = next; if (next.length > 0) state.looked++ },
    setSpellCheckerDictionaryDownloadURL: (url: string) => { state.url = url },
    once: (event: string, listener: () => void) => events.once(event, listener)
  } as unknown as DictionarySession & { events: EventEmitter, state: typeof state }
}

describe('DictionaryDownload', () => {
  it('holds the download as each session is made', () => {
    const download = new DictionaryDownload()
    const first = session()
    download.add(first)
    expect(first.state.url).toBe(HELD_ADDRESS)
  })

  it('has one session fetch, then the others read, and every language is kept', () => {
    const download = new DictionaryDownload()
    const quiet = session([])
    const first = session()
    const second = session()
    for (const made of [quiet, first, second]) download.add(made)
    download.allow()
    download.allow()
    expect(first.state).toEqual({ languages: ['en-US'], url: DICTIONARY_HOST, looked: 1 })
    expect(second.state.looked).toBe(0)
    first.events.emit('spellcheck-dictionary-initialized')
    expect(second.state).toMatchObject({ languages: ['en-US'], looked: 1 })
    expect(quiet.state).toMatchObject({ languages: [], looked: 0 })
  })

  it('holds again after a fetch that failed, and tries at the next call', () => {
    const download = new DictionaryDownload()
    const first = session()
    download.add(first)
    download.allow()
    first.events.emit('spellcheck-dictionary-download-failure')
    expect(first.state.url).toBe(HELD_ADDRESS)
    download.allow()
    expect(first.state).toMatchObject({ url: DICTIONARY_HOST, looked: 2 })
  })

  it('leaves the address open for a session made after the fetch was allowed', () => {
    const download = new DictionaryDownload()
    download.add(session())
    download.allow()
    const later = session()
    download.add(later)
    expect(later.state.url).toBe('')
  })
})

describe('DictionaryMoment', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function tab (url = 'https://example.eth/'): EventEmitter & WatchedTab {
    return Object.assign(new EventEmitter(), { getURL: () => url }) as unknown as EventEmitter & WatchedTab
  }
  const load = (page: EventEmitter, status = 200): void => {
    page.emit('did-start-loading')
    page.emit('did-navigate', {}, '', status)
    page.emit('did-finish-load')
    page.emit('did-stop-loading')
  }

  it('comes once a web page is whole and no tab has loaded for the quiet time', () => {
    const wanted = vi.fn()
    const moment = new DictionaryMoment(wanted)
    const first = tab()
    const other = tab()
    moment.watch(first)
    load(first)
    vi.advanceTimersByTime(QUIET_MS - 1)
    moment.watch(other)
    vi.advanceTimersByTime(QUIET_MS)
    expect(wanted).not.toHaveBeenCalled()
    other.emit('did-stop-loading')
    vi.advanceTimersByTime(QUIET_MS)
    expect(wanted).toHaveBeenCalledTimes(1)
  })

  it("does not come for Orivon's own pages or for an error page", () => {
    const wanted = vi.fn()
    const moment = new DictionaryMoment(wanted)
    for (const [page, status] of [[tab('orivon://settings'), 200], [tab(), 503]] as const) {
      moment.watch(page)
      load(page, status)
    }
    vi.advanceTimersByTime(QUIET_MS * 3)
    expect(wanted).not.toHaveBeenCalled()
  })

  it('comes at once when a character is typed, and not for a shortcut', () => {
    const wanted = vi.fn()
    const moment = new DictionaryMoment(wanted)
    const page = tab()
    moment.watch(page)
    page.emit('before-input-event', {}, { type: 'keyDown', key: 'l', control: true, meta: false })
    page.emit('before-input-event', {}, { type: 'keyDown', key: 'Tab', control: false, meta: false })
    expect(wanted).not.toHaveBeenCalled()
    page.emit('before-input-event', {}, { type: 'keyDown', key: 'a', control: false, meta: false })
    expect(wanted).toHaveBeenCalledTimes(1)
    expect(moment.hasCome).toBe(true)
  })
})
