import { describe, expect, it } from 'vitest'
import { committedPageOrigin, topFrameOrigin } from '../top-frame-origin.js'

function sender (overrides: { destroyed?: boolean } = {}) {
  const main = {}
  return { main, contents: { isDestroyed: () => overrides.destroyed === true, mainFrame: main } }
}

describe('topFrameOrigin', () => {
  it('gives the committed origin of the top frame that sent the message', () => {
    const { main, contents } = sender()
    const frame = Object.assign(main, { origin: 'https://real.example' })
    expect(topFrameOrigin({ sender: contents, senderFrame: frame } as never)).toBe('https://real.example')
  })

  it('gives the origin of an extension page as Electron writes it', () => {
    const { main, contents } = sender()
    const frame = Object.assign(main, { origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' })
    expect(topFrameOrigin({ sender: contents, senderFrame: frame } as never)).toBe('chrome-extension://abcdefghijklmnopabcdefghijklmnop')
  })

  it('gives nothing for a frame that is not the sender\'s top frame', () => {
    const { contents } = sender()
    expect(topFrameOrigin({ sender: contents, senderFrame: { origin: 'https://real.example' } } as never)).toBeUndefined()
  })

  it('gives nothing for a frame that is gone and for a destroyed sender', () => {
    const { main, contents } = sender()
    expect(topFrameOrigin({ sender: contents, senderFrame: null } as never)).toBeUndefined()
    const dead = sender({ destroyed: true })
    expect(topFrameOrigin({ sender: dead.contents, senderFrame: Object.assign(dead.main, { origin: 'https://real.example' }) } as never)).toBeUndefined()
    void main
  })

  it('gives nothing when the origin is not text', () => {
    const { main, contents } = sender()
    expect(topFrameOrigin({ sender: contents, senderFrame: Object.assign(main, { origin: 7 }) } as never)).toBeUndefined()
    expect(topFrameOrigin({ sender: contents, senderFrame: main } as never)).toBeUndefined()
  })

  it('gives nothing when reading the frame throws, as a frame destroyed under the call does', () => {
    const { main, contents } = sender()
    Object.defineProperty(main, 'origin', { get: () => { throw new Error('Render frame was disposed') } })
    expect(topFrameOrigin({ sender: contents, senderFrame: main } as never)).toBeUndefined()
  })
})

describe('committedPageOrigin', () => {
  const page = (mainFrame: object, destroyed = false) => ({ isDestroyed: () => destroyed, mainFrame }) as never

  it('gives the origin of the document the tab holds', () => {
    expect(committedPageOrigin(page({ url: 'https://site.example/a?b', origin: 'https://site.example' }))).toBe('https://site.example')
  })

  it('gives nothing for a document served without an origin of its own, whatever its address says', () => {
    expect(committedPageOrigin(page({ url: 'https://site.example/upload', origin: 'null' }))).toBeNull()
  })

  it('gives nothing for a destroyed tab and for a frame that cannot be read', () => {
    expect(committedPageOrigin(page({ url: 'https://site.example/', origin: 'https://site.example' }, true))).toBeNull()
    expect(committedPageOrigin({ isDestroyed: () => false, get mainFrame (): never { throw new Error('gone') } } as never)).toBeNull()
  })
})
