import { describe, expect, it } from 'vitest'
import { MIN_PAGE_WINDOW_WIDTH } from '../features.js'
import { pageWindowMinWidth } from '../min-width.js'

describe('the narrowest a page window can be made', () => {
  it('is the floor for a short name, whatever stands before it', () => {
    expect(pageWindowMinWidth('https://accounts.example.com.other.net/', 'linux')).toBe(MIN_PAGE_WINDOW_WIDTH)
  })

  it('grows with the site\'s own name, and needs less where the window buttons take less', () => {
    const url = `https://${'wm'.repeat(20)}.net/`
    expect(pageWindowMinWidth(url, 'linux')).toBeGreaterThan(MIN_PAGE_WINDOW_WIDTH)
    expect(pageWindowMinWidth(url, 'win32')).toBe(pageWindowMinWidth(url, 'linux'))
    expect(pageWindowMinWidth(url, 'darwin')).toBe(pageWindowMinWidth(url, 'linux') - 50)
  })
})
