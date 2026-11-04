import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, it } from 'vitest'
import { attachShellPageLog, PAGE_LINES_PER_MINUTE } from '../shell-page-log.js'

function page (initial: string, devOrigin?: string) {
  let url = initial
  let destroyed = false
  let clock = 0
  const timers: Array<() => void> = []
  const wc = Object.assign(new EventEmitter(), { getURL: () => url, isDestroyed: () => destroyed })
  const lines: Array<[string, string]> = []
  attachShellPageLog(wc as unknown as WebContents, (level, text) => { lines.push([level, text]) }, () => devOrigin, {
    now: () => clock,
    setTimer: (callback) => { timers.push(callback) }
  })
  return {
    lines, timers,
    goTo: (next: string) => { url = next },
    destroy: () => { destroyed = true },
    advance: (ms: number) => { clock += ms },
    print: (level: string, message: string, sourceId = '', lineNumber = 0) => wc.emit('console-message', { level, message, sourceId, lineNumber }),
    preloadFailed: (path: string, error: unknown) => wc.emit('preload-error', {}, path, error)
  }
}

describe('which pages count as Orivon\'s own', () => {
  it('logs the errors and warnings of an orivon:// page, the window UI, an overlay and the new tab', () => {
    for (const [url, tag] of [
      ['orivon://settings/privacy', 'settings'],
      ['orivon-shell://renderer/index.html', 'chrome'],
      ['orivon-shell://renderer/overlay/index.html', 'overlay'],
      ['orivon-shell://renderer/newtab/index.html', 'newtab']
    ] as const) {
      const { lines, print } = page(url)
      print('error', 'boom', 'orivon-shell://renderer/x/page.ts', 7)
      print('warning', 'hmm')
      expect(lines).toEqual([['error', `[renderer:${tag}] boom (x/page.ts:7)`], ['warn', `[renderer:${tag}] hmm`]])
    }
  })

  it('logs the dev server\'s pages only while one runs', () => {
    const withDev = page('http://localhost:5173/overlay/index.html', 'http://localhost:5173')
    withDev.print('error', 'boom')
    expect(withDev.lines).toHaveLength(1)
    const without = page('http://localhost:5173/overlay/index.html')
    without.print('error', 'boom')
    expect(without.lines).toEqual([])
  })

  it('logs nothing of a website, an app, an extension page or a blank page, whatever they print', () => {
    for (const url of ['https://example.org/', 'https://abc.eth/', 'chrome-extension://abc/popup.html', 'about:blank', '', 'orivon-shell://other/x']) {
      const { lines, print, preloadFailed } = page(url)
      print('error', 'secret thing the person browses')
      print('warning', 'another')
      preloadFailed('/app/preload.js', new Error('x'))
      expect(lines).toEqual([])
    }
  })

  it('follows the address at the moment of each event: a tab is covered only while it shows an Orivon page', () => {
    const { lines, print, goTo } = page('https://example.org/')
    print('error', 'one')
    goTo('orivon://settings/')
    print('error', 'two')
    goTo('https://example.org/again')
    print('error', 'three')
    expect(lines).toEqual([['error', '[renderer:settings] two']])
  })

  it('ignores the routine levels', () => {
    const { lines, print } = page('orivon://settings/')
    print('info', 'a')
    print('debug', 'b')
    print('log', 'c')
    expect(lines).toEqual([])
  })

  it('does not read the address of contents that were destroyed', () => {
    const { lines, print, destroy } = page('orivon://settings/')
    destroy()
    print('error', 'late')
    expect(lines).toEqual([])
  })
})

describe('a preload that threw', () => {
  it('is one error line for an Orivon page, with the preload\'s folder and file and the top of the stack', () => {
    const { lines, preloadFailed } = page('orivon-shell://renderer/index.html')
    const error = new Error('boom')
    error.stack = ['Error: boom', ...Array.from({ length: 12 }, (_, i) => `    at frame${String(i)} (/app/preload/shell.js:${String(i)}:1)`)].join('\n')

    preloadFailed('/opt/orivon/out/preload/shell.js', error)

    expect(lines).toHaveLength(1)
    const [level, text] = lines[0]!
    expect(level).toBe('error')
    expect(text.split('\n')).toHaveLength(5)
    expect(text).toContain('[renderer:chrome] its preload threw (preload/shell.js): Error: boom')
    expect(text).not.toContain('/opt/orivon')
  })
})

describe('the allowance of a page', () => {
  it('writes the first lines of a minute, none of the rest, and one line saying how many were left out', () => {
    const { lines, print, timers, advance } = page('orivon://settings/')
    for (let i = 0; i < PAGE_LINES_PER_MINUTE + 37; i += 1) print('error', `loop ${String(i)}`)
    expect(lines).toHaveLength(PAGE_LINES_PER_MINUTE)
    expect(timers).toHaveLength(1)

    advance(60_000)
    timers[0]!()

    expect(lines).toHaveLength(PAGE_LINES_PER_MINUTE + 1)
    expect(lines.at(-1)).toEqual(['warn', '[renderer:settings] 37 more messages in the last minute were left out'])
  })

  it('counts a preload failure against the same allowance', () => {
    const { lines, print, preloadFailed } = page('orivon://settings/')
    for (let i = 0; i < PAGE_LINES_PER_MINUTE; i += 1) print('error', 'x')
    preloadFailed('/a/b.js', new Error('late'))
    expect(lines).toHaveLength(PAGE_LINES_PER_MINUTE)
  })

  it('is each page\'s own: one that loops does not use up another\'s', () => {
    const looping = page('orivon://settings/')
    const quiet = page('orivon://history/')
    for (let i = 0; i < 100; i += 1) looping.print('error', 'x')
    quiet.print('error', 'the one that matters')
    expect(quiet.lines).toEqual([['error', '[renderer:history] the one that matters']])
  })

  it('does not count the messages of a website, which are not written', () => {
    const { lines, print, goTo } = page('https://example.org/')
    for (let i = 0; i < 500; i += 1) print('error', 'x')
    goTo('orivon://settings/')
    print('error', 'first of the page')
    expect(lines).toHaveLength(1)
  })
})
