import { describe, expect, it } from 'vitest'
import { dropsByPort, middle, parseArgs } from '../udp-speed-probe.mjs'

describe('udp-speed-probe', () => {
  it('takes the middle of a list, between the two of an even one', () => {
    expect(middle([3, 1, 2])).toBe(2)
    expect(middle([10, 1, 3, 2])).toBe(2.5)
  })

  it('reads what the system dropped at each port', () => {
    const table = `   sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode ref pointer drops
  363: 0100007F:9C4B 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 1234 2 0000000000000000 17
  900: 00000000:0044 00000000:0000 07 00000000:00000000 00:00000000 00000000     0        0 1235 2 0000000000000000 0
`
    expect([...dropsByPort(table)]).toEqual([[40011, 17], [68, 0]])
  })

  it('reads its arguments, several programs among them, and refuses one it does not know', () => {
    expect(parseArgs(['--runs', '2', '--only', 'send,hear', '--program', 'a=/x/bare.wasm', '--program', 'b=/y=z/bare.wasm'])).toMatchObject({ runs: 2, mb: 100, only: ['send', 'hear'], programs: { a: '/x/bare.wasm', b: '/y=z/bare.wasm' } })
    expect(() => parseArgs(['--nonsense', '1'])).toThrow('--nonsense')
    expect(() => parseArgs(['--runs'])).toThrow('--runs')
  })
})
