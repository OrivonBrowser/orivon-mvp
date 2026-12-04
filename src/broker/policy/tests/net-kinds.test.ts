import { describe, expect, it } from 'vitest'
import { isNetKind, NET_CAPABILITY_KINDS } from '../net-kinds.js'

describe('the capability kinds that give a socket', () => {
  it('are every connect, listen, datagram bind and send kind, and the https connect', () => {
    expect([...NET_CAPABILITY_KINDS].sort()).toEqual(['https.connect', 'tcp.connect', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network', 'udp.send'])
  })

  it('are told from the kinds that give none', () => {
    for (const kind of NET_CAPABILITY_KINDS) expect(isNetKind(kind)).toBe(true)
    expect(isNetKind('fs.read')).toBe(false)
    expect(isNetKind('secrets')).toBe(false)
  })
})
