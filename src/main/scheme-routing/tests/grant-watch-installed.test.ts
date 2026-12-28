import { describe, expect, it } from 'vitest'
import { forgetChoicesWhenGrantEnds } from '../grant-watch.js'
import { SchemeChoices } from '../scheme-choices.js'

// A grant that ends takes back the choices the browser remembers, never the scheme an installed integration takes: that row needs no grant.

describe('a site with no grant left whose installed integration takes a scheme', () => {
  it('forgets the remembered choice and leaves the installed one', () => {
    const forgotten: string[] = []
    let fire: (origin: string) => void = () => {}
    const choices = {
      schemesOf: () => ['magnet', 'mailto'],
      choicesOf: () => ['magnet'],
      forget: (scheme: string) => { forgotten.push(scheme); return true }
    } as unknown as SchemeChoices
    forgetChoicesWhenGrantEnds({
      onGrantsChanged: (listener) => { fire = listener; return () => {} },
      app: { hasGrantsSync: () => false, isRegisteredSync: () => true, persistedAppsSync: () => [] }
    }, choices)
    fire('https://mail.example')
    expect(forgotten).toEqual(['magnet'])
  })
})
