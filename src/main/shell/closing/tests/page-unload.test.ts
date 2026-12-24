import { afterEach, describe, expect, it, vi } from 'vitest'
import { ANSWER_LIMIT_MS, OWN_ANSWER_MS, askPage, closeAsking, mayObject } from '../page-unload.js'
import { FakePage, fakeRecord } from './fake-page.js'

afterEach(() => { vi.useRealTimers() })

const key = (page: FakePage, key: string, extra: object = {}): void => { page.emit('before-input-event', {}, { type: 'keyDown', key, control: false, meta: false, ...extra }) }

describe('which pages a close asks', () => {
  it('asks only a page the person pressed into', () => {
    const page = new FakePage('objects')
    expect(mayObject(fakeRecord(page))).toBe(false)
    page.press()
    expect(mayObject(fakeRecord(page))).toBe(true)
  })

  it('does not take the keys of a shortcut for a press, so closing with the keyboard asks an untouched page nothing', () => {
    const page = new FakePage('objects')
    key(page, 'Control', { control: true })
    key(page, 'w', { control: true })
    key(page, 'Escape')
    expect(mayObject(fakeRecord(page))).toBe(false)
    key(page, 'v', { control: true })
    expect(mayObject(fakeRecord(page))).toBe(true)
  })

  it('counts a typed key, and starts over with a new document', () => {
    const page = new FakePage()
    key(page, 'a')
    expect(mayObject(fakeRecord(page))).toBe(true)
    page.emit('did-frame-navigate', {}, 'https://a.example/frame', 200, 'OK', false)
    expect(mayObject(fakeRecord(page))).toBe(true)
    page.emit('did-frame-navigate', {}, 'https://a.example/next', 200, 'OK', true)
    expect(mayObject(fakeRecord(page))).toBe(false)
  })

  it('never asks a tab with no live page of a website: asleep, crashed, the new tab, a page of the shell, destroyed', () => {
    const page = new FakePage('objects')
    page.press()
    for (const over of [{ sleeping: {} as never }, { crashed: 'crashed' }, { isDashboardTab: true }, { internalPage: 'settings' as const }]) {
      expect(mayObject(fakeRecord(page, over))).toBe(false)
    }
    page.destroyed = true
    expect(mayObject(fakeRecord(page))).toBe(false)
  })
})

describe('asking one page', () => {
  it('answers what the page said, and keeps the page either way', async () => {
    for (const answer of ['free', 'objects'] as const) {
      const page = new FakePage(answer)
      expect(await askPage(page.contents)).toBe(answer === 'objects')
      expect(page.destroyed).toBe(false)
      expect(closeAsking(page.contents)).toBe(false)
    }
  })

  it('shares one question between two askers', async () => {
    const page = new FakePage('objects')
    const [first, second] = [askPage(page.contents), askPage(page.contents)]
    expect(closeAsking(page.contents)).toBe(true)
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(page.close).toHaveBeenCalledTimes(1)
  })

  it('takes a page that does not answer to object, and leaves no timer behind', async () => {
    vi.useFakeTimers()
    const page = new FakePage('silent')
    const answer = askPage(page.contents)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(await answer).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(page.listenerCount('-before-unload-fired')).toBe(0)
  })

  it('does not take a yes Chromium gave for a busy page as the page\'s own', async () => {
    vi.useFakeTimers()
    for (const [after, objects] of [[OWN_ANSWER_MS - 1, false], [OWN_ANSWER_MS, true]] as const) {
      const page = new FakePage('silent')
      const answer = askPage(page.contents)
      await vi.advanceTimersByTimeAsync(after)
      page.emit('-before-unload-fired', { preventDefault: () => {} }, true)
      expect(await answer).toBe(objects)
    }
  })

  it('does not close a page whose answer is no longer waited for', async () => {
    vi.useFakeTimers()
    const page = new FakePage('objects')
    let run: () => void = () => {}
    page.mainFrame.executeJavaScript.mockImplementation(async () => await new Promise<undefined>((resolve) => { run = () => { resolve(undefined) } }))
    const answer = askPage(page.contents)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(await answer).toBe(true)
    run()
    await vi.advanceTimersByTimeAsync(0)
    expect(page.close).not.toHaveBeenCalled()
  })
})
