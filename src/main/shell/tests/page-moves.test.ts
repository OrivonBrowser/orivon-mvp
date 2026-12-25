import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { followLastMove, watchNewDocument } from '../page-moves.js'

const APP = 'https://app.example'

function contents (): EventEmitter & { loadURL: ReturnType<typeof vi.fn>, isDestroyed: () => boolean } {
  return Object.assign(new EventEmitter(), { loadURL: vi.fn(async () => {}), isDestroyed: () => false })
}

function followed (isCurrent = (): boolean => true, referrer?: { url: string, policy: 'default' }) {
  const from = contents()
  const to = contents()
  followLastMove(from as never, to as never, `${APP}/`, referrer, isCurrent)
  const write = (url: string, isMainFrame = true): void => { from.emit('did-navigate-in-page', {}, url, isMainFrame) }
  return { from, to, write }
}

describe('followLastMove', () => {
  it('sends the new view to the last address the old page wrote, once it has left', () => {
    const { from, to, write } = followed()
    write(`${APP}/?q=1`)
    write(`${APP}/?q=2`)
    expect(to.loadURL).not.toHaveBeenCalled()
    from.emit('did-navigate', {}, 'about:blank')
    write(`${APP}/?q=3`)
    to.emit('did-navigate', {}, `${APP}/`)
    expect(to.loadURL.mock.calls).toEqual([[`${APP}/?q=2`, undefined]])
  })

  it('sends it as the new view commits, when that is first, and keeps the referrer', () => {
    const referrer = { url: 'https://from.example/', policy: 'default' as const }
    const { to, write } = followed(undefined, referrer)
    write(`${APP}/#part`)
    to.emit('did-navigate', {}, `${APP}/`)
    expect(to.loadURL).toHaveBeenCalledWith(`${APP}/#part`, { httpReferrer: referrer })
  })

  it('sends it when the old view is closed', () => {
    const { from, to, write } = followed()
    write(`${APP}/?q=1`)
    from.emit('destroyed')
    expect(to.loadURL).toHaveBeenCalledTimes(1)
  })

  it('loads nothing when the page wrote no other address of its own origin in its main frame', () => {
    const { from, to, write } = followed()
    write(`${APP}/`)
    write('https://other.example/?q=1')
    write(`${APP}/frame?q=1`, false)
    from.emit('did-navigate', {}, 'about:blank')
    expect(to.loadURL).not.toHaveBeenCalled()
  })

  it('leaves a new view that was sent elsewhere alone, and one the tab no longer shows', () => {
    const sent = followed()
    sent.write(`${APP}/?q=1`)
    sent.to.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://typed.example/' })
    sent.from.emit('did-navigate', {}, 'about:blank')
    expect(sent.to.loadURL).not.toHaveBeenCalled()
    const replaced = followed(() => false)
    replaced.write(`${APP}/?q=1`)
    replaced.from.emit('did-navigate', {}, 'about:blank')
    expect(replaced.to.loadURL).not.toHaveBeenCalled()
  })

  it('is not stopped by the load of the target itself', () => {
    const { from, to, write } = followed()
    to.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: `${APP}/` })
    write(`${APP}/?q=1`)
    from.emit('did-navigate', {}, 'about:blank')
    expect(to.loadURL).toHaveBeenCalledTimes(1)
  })
})

describe('watchNewDocument', () => {
  it('tells a document that was replaced from an address written in place, until stopped', () => {
    const page = contents()
    const first = watchNewDocument(page as never)
    page.emit('did-navigate-in-page', {}, `${APP}/?q=1`, true)
    expect(first.replaced()).toBe(false)
    page.emit('did-navigate', {}, `${APP}/next`)
    expect(first.replaced()).toBe(true)
    const second = watchNewDocument(page as never)
    second.stop()
    page.emit('did-navigate', {}, `${APP}/after`)
    expect(second.replaced()).toBe(false)
  })
})
