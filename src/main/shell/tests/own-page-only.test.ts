import { describe, expect, it } from 'vitest'
import { ownPageOnly } from '../own-page-only.js'

const framed = (url: string): { url: string, origin: string } => ({ url, origin: URL.canParse(url) ? new URL(url).origin : 'null' })
const page = (url: string, frames: readonly string[]): Parameters<typeof ownPageOnly>[0] => ({ getURL: () => url, mainFrame: { framesInSubtree: [framed(url), ...frames.map(framed)] } })

describe('ownPageOnly', () => {
  it('holds for a page with no frame, and for frames of its own site, however deep', () => {
    expect(ownPageOnly(page('https://shop.example/a', []))).toBe(true)
    expect(ownPageOnly(page('https://shop.example/a', ['https://shop.example/embed', 'https://shop.example/b?x=1']))).toBe(true)
  })

  it('fails for a frame of another site, of another port or scheme, and for one with no origin', () => {
    for (const frame of ['https://ads.example/', 'https://shop.example:8443/', 'http://shop.example/', 'about:blank', 'data:text/html,x', '']) {
      expect(ownPageOnly(page('https://shop.example/a', ['https://shop.example/ok', frame])), frame).toBe(false)
    }
  })

  it('fails for a sandboxed frame, whose address is the site\'s and whose origin is not', () => {
    const sandboxed = { getURL: () => 'https://shop.example/a', mainFrame: { framesInSubtree: [framed('https://shop.example/a'), { url: 'https://shop.example/upload', origin: 'null' }] } }
    expect(ownPageOnly(sandboxed)).toBe(false)
  })

  it('fails for a page with no origin, and for a page whose frames cannot be read', () => {
    expect(ownPageOnly(page('about:blank', []))).toBe(false)
    const broken = { getURL: () => 'https://shop.example/', get mainFrame (): never { throw new Error('destroyed') } }
    expect(ownPageOnly(broken)).toBe(false)
  })
})
