// What the guards hold once the computer's proxy asked the bridge for a sign-in: only a name on the integration path, and only while the sign-in stands.

import { describe, expect, it } from 'vitest'
import type { NamePath } from '../../../protocols/name-router.js'
import type { MirrorReason } from '../proxy-mirror/mirror-status.js'
import { createSignInHold } from '../sign-in-hold.js'

function rig (reason: MirrorReason) {
  let current = reason
  const paths: Record<string, NamePath> = { 'vitalik.eth': 'integration', 'example.com': 'engine' }
  const hold = createSignInHold({ status: () => ({ reason: current }), pathOf: (host) => paths[host] ?? 'engine' })
  return { hold, set: (next: MirrorReason): void => { current = next } }
}

describe('the hold for a proxy that asks for a sign-in', () => {
  it('stands while the mirror says so, and ends when the bridge is tried again', () => {
    const { hold, set } = rig('sign-in')
    expect(hold.standing()).toBe(true)
    set('unsupported')
    expect(hold.standing()).toBe(false)
  })

  it('holds a name on the integration path, in any scheme, and no other host', () => {
    const { hold } = rig('sign-in')
    expect(hold.holdsUrl('https://vitalik.eth/')).toBe(true)
    expect(hold.holdsUrl('wss://vitalik.eth:8443/x')).toBe(true)
    expect(hold.holdsUrl('https://example.com/')).toBe(false)
  })

  it('holds nothing while no sign-in stands, and nothing for a URL that does not parse', () => {
    const { hold } = rig('copied')
    expect(hold.holdsUrl('https://vitalik.eth/')).toBe(false)
    const signed = rig('sign-in').hold
    expect(signed.holdsUrl('not a url')).toBe(false)
  })
})
