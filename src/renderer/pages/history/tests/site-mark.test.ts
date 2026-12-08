import { describe, expect, it } from 'vitest'
import { nameBadgeOf, schemeBadgeOf } from '../site-mark.js'

describe('the badge of an address whose scheme an installed protocol serves', () => {
  it('is the scheme in its own letters, in the one colour every badge takes', () => {
    expect(schemeBadgeOf('mynet:', ['mynet', 'other'])).toEqual({ text: 'MYNET', color: 'address', title: 'MYNET' })
  })

  it('is none for a scheme nothing installed serves, whatever it is called', () => {
    for (const scheme of ['https:', 'mynet:', 'constructor:', '__proto__:', ':', '']) expect(schemeBadgeOf(scheme, ['other']), scheme).toBeUndefined()
    expect(schemeBadgeOf('mynet:', [])).toBeUndefined()
  })
})

describe('the badge of a name a resolver of the profile answers', () => {
  it('is the domain as the resolver writes it, in the same colour, for a name under it', () => {
    expect(nameBadgeOf('vitalik.eth', ['.eth', '.sol'])).toEqual({ text: '.eth', color: 'address', title: 'A .eth name' })
    expect(nameBadgeOf('app.linagee.sol', ['.eth', '.sol'])).toEqual({ text: '.sol', color: 'address', title: 'A .sol name' })
  })

  it('is none for any other host, whatever its last label is called', () => {
    for (const host of ['example.com', 'eth', 'sol', 'x.constructor', 'x.__proto__', 'x.eth.limo', '.eth', '']) expect(nameBadgeOf(host, ['.eth', '.sol']), host).toBeUndefined()
    expect(nameBadgeOf('vitalik.eth', [])).toBeUndefined()
  })

  it('is none for a domain that is no top-level domain as written', () => {
    expect(nameBadgeOf('vitalik.eth', ['eth', '.', ''])).toBeUndefined()
  })
})
