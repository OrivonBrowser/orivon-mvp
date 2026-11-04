import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { logResponsiveness } from '../signals/responsiveness-log.js'

afterEach(() => { vi.restoreAllMocks() })

function page (url = 'https://slow.example/deep/path?q=1', privateWindow = false) {
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false, getURL: () => url })
  let clock = 1000
  let waiting = false
  logResponsiveness(wc as unknown as WebContents, () => waiting, () => privateWindow, () => clock)
  return { wc, advance: (ms: number) => { clock += ms }, waitOnDialog: (on: boolean) => { waiting = on } }
}

describe('logResponsiveness', () => {
  it('names no address for a page in a private window', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc } = page('https://slow.example/deep/path?q=1', true)

    wc.emit('unresponsive')
    wc.emit('responsive')

    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      '[orivon][tab] the page on (private window) stopped responding',
      '[orivon][tab] the page on (private window) responded again after 0.0 s'
    ])
  })

  it('writes one line when the page stops answering and one, with how long, when it answers', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc, advance } = page()

    wc.emit('unresponsive')
    advance(7400)
    wc.emit('responsive')

    expect(warn.mock.calls.map((call) => call[0])).toEqual([
      '[orivon][tab] the page on https://slow.example stopped responding',
      '[orivon][tab] the page on https://slow.example responded again after 7.4 s'
    ])
  })

  it('counts a second unresponsive event during the same hang as the same hang', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc, advance } = page()

    wc.emit('unresponsive')
    advance(1000)
    wc.emit('unresponsive')
    advance(1000)
    wc.emit('responsive')

    expect(warn).toHaveBeenCalledTimes(2)
    expect(String(warn.mock.calls[1]![0])).toContain('after 2.0 s')
  })

  it('says nothing for a page waiting on its own dialog, nor when it answers after that', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc, waitOnDialog } = page()
    waitOnDialog(true)

    wc.emit('unresponsive')
    wc.emit('responsive')

    expect(warn).not.toHaveBeenCalled()
  })

  it('says nothing about a responsive event that no hang came before', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wc } = page()
    wc.emit('responsive')
    expect(warn).not.toHaveBeenCalled()
  })
})
