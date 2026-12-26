import { describe, expect, it } from 'vitest'
import { committedUrl } from '../committed-url.js'

const page = (url: string, destroyed = false): any => ({ isDestroyed: () => destroyed, mainFrame: { url }, getURL: () => 'https://still.loading.example/' })

describe('committedUrl', () => {
  it('is the address of the document held, not of a load under way', () => {
    expect(committedUrl(page('https://a.example/'))).toBe('https://a.example/')
  })

  it('is nothing before the first document, for a gone page, and when reading it throws', () => {
    expect(committedUrl(page(''))).toBeUndefined()
    expect(committedUrl(page('https://a.example/', true))).toBeUndefined()
    expect(committedUrl({ isDestroyed: () => false, get mainFrame (): never { throw new Error('gone') } } as never)).toBeUndefined()
  })
})
