import { describe, expect, it } from 'vitest'
import { fitStart, pageWindowAddress } from '../chrome/page-window-address.js'

describe('the address a page window writes', () => {
  it('is the host alone: no scheme, path or usual port, and the port when it is not the usual one', () => {
    expect(pageWindowAddress('https://accounts.example.com/sign-in?x=1#y')).toBe('accounts.example.com')
    expect(pageWindowAddress('http://127.0.0.1:8080/a')).toBe('127.0.0.1:8080')
    expect(pageWindowAddress('https://bank.example@evil.example/')).toBe('evil.example')
  })

  it('keeps any other scheme, and names a page with no host by its scheme alone', () => {
    expect(pageWindowAddress('ipfs://bafy123/page')).toBe('ipfs://bafy123')
    expect(pageWindowAddress('data:text/html,<p>bank.example')).toBe('data:')
    expect(pageWindowAddress('blob:https://app.example/1234')).toBe('app.example')
    expect(pageWindowAddress('about:blank')).toBe('about:blank')
  })
})

describe('cutting a host that does not fit', () => {
  const room = (count: number) => (shown: string): boolean => [...shown].length <= count

  it('leaves out the start, never the end', () => {
    expect(fitStart('accounts.example.com.other.net', room(12))).toBe('…m.other.net')
    expect(fitStart('other.net', room(12))).toBe('other.net')
  })

  it('shows only the mark when nothing fits', () => {
    expect(fitStart('other.net', room(0))).toBe('…')
  })
})
