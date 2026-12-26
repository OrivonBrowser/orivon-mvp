// How a host is read as the name a chain is asked about: an IPv6 literal is recognised by the repository's address parser, as written, and any other colon is no name.

import { describe, expect, it } from 'vitest'
import { spellHost } from '../host-spelling.js'

describe('the spelling of a host', () => {
  it.each(['::1', '2606:2800:220:1::1', '::ffff:93.184.216.34', '[::1]', '[2606:2800:220:1::1]:443', '[::FFFF:1.2.3.4]'])('reads the IPv6 literal %j as the engine\'s', (host) => {
    expect(spellHost(host)).toEqual({ kind: 'engine' })
  })

  it.each(['1:2:3', ':::1', '1::2::3', 'fe80::1%eth0', ' ::1', '::1 ', '::g', '[1.2.3.4]', '[::1', '::1]', '[::1%eth0]'])('refuses %j: a spelling that is not an IPv6 literal as written is no host', (host) => {
    expect(spellHost(host)).toEqual({ kind: 'invalid' })
  })

  it('drops a single :port and reads the name under the last label', () => {
    expect(spellHost('Bob.Sol:443')).toEqual({ kind: 'name', name: 'bob.sol', namespace: '.sol' })
    expect(spellHost('localhost')).toEqual({ kind: 'engine' })
    expect(spellHost('93.184.216.34')).toEqual({ kind: 'engine' })
  })

  it('reads a host with an underscore as a name, as the engine opens it', () => {
    expect(spellHost('my_shop.example.com')).toEqual({ kind: 'name', name: 'my_shop.example.com', namespace: '.com' })
  })
})
