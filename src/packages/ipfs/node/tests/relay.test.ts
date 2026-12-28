import { describe, expect, it } from 'vitest'
import { MAX_RELAY_ADDRESS, RELAY_OPTION, isEmptyOrRelayAddress, relayAddressProblem, relayOptions } from '../relay.js'

const ID = '12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** A SHA-256 multihash in base58, the older form of a peer id. */
const OLD_ID = 'QmNnooDu7bfjPFoTZYxMNLWUQJyrVwtbZg5gBMjTezGAJN'
const GOOD = [
  `/ip4/93.184.216.34/tcp/4821/p2p/${ID}`,
  `/dns4/relay.example.org/tcp/443/p2p/${ID}`,
  `/dns6/relay.example.org/tcp/4001/p2p/${OLD_ID}`,
  `/ip6/2606:4700:4700::1111/tcp/4001/p2p/${ID}`
]

describe('relayAddressProblem', () => {
  it.each(GOOD)('accepts a libp2p address with a /p2p/ relay id: %s', (address) => {
    expect(relayAddressProblem(address)).toBeUndefined()
  })

  it.each([
    ['no /p2p/ part', '/ip4/93.184.216.34/tcp/4821'],
    ['no leading slash', `ip4/93.184.216.34/tcp/4821/p2p/${ID}`],
    ['a trailing slash', `/ip4/93.184.216.34/tcp/4821/p2p/${ID}/`],
    ['a circuit address', `/ip4/93.184.216.34/tcp/4821/p2p/${ID}/p2p-circuit/p2p/${ID}`],
    ['udp', `/ip4/93.184.216.34/udp/4821/p2p/${ID}`],
    ['a port of zero', `/ip4/93.184.216.34/tcp/0/p2p/${ID}`],
    ['a port past 65535', `/ip4/93.184.216.34/tcp/65536/p2p/${ID}`],
    ['a port with a leading zero', `/ip4/93.184.216.34/tcp/04821/p2p/${ID}`],
    ['a relay id that is not a peer id', '/ip4/93.184.216.34/tcp/4821/p2p/not-a-peer'],
    ['a relay id of a CID', '/ip4/93.184.216.34/tcp/4821/p2p/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'],
    ['a plain web address', 'https://relay.example.org'],
    ['text', 'my relay'],
    ['a space', `/ip4/93.184.216.34/tcp/4821/p2p/${ID} `]
  ])('refuses %s', (_name, address) => {
    expect(relayAddressProblem(address)).toBeDefined()
  })

  it.each([
    ['loopback', '127.0.0.1'],
    ['a private range', '192.168.1.20'],
    ['link-local', '169.254.1.1'],
    ['unspecified', '0.0.0.0']
  ])('refuses %s, which the node cannot reach from the confined network', (_name, host) => {
    expect(relayAddressProblem(`/ip4/${host}/tcp/4821/p2p/${ID}`)).toBe('A relay must be on a public address.')
  })

  it('refuses a local name and a name that is not one, whatever the family', () => {
    for (const host of ['localhost', 'relay.localhost', 'bad name', '-bad.example.org', 'a..b']) {
      expect(relayAddressProblem(`/dns4/${host}/tcp/4821/p2p/${ID}`)).toBeDefined()
    }
    expect(relayAddressProblem(`/ip4/relay.example.org/tcp/4821/p2p/${ID}`)).toBeDefined()
    expect(relayAddressProblem(`/ip6/::1/tcp/4821/p2p/${ID}`)).toBeDefined()
  })

  it('refuses an address longer than the setting holds', () => {
    expect(relayAddressProblem(`/dns4/${'a'.repeat(MAX_RELAY_ADDRESS)}.example.org/tcp/4821/p2p/${ID}`)).toBe('The address is too long.')
  })

  it('refuses an identity id that holds more than a short key, and a hash of the wrong size', () => {
    // 0x00 (identity), length 43, then 43 bytes; and 0x12 (sha2-256) with a 31-byte digest.
    const bytes = (head: number[], length: number): string => {
      const raw = Uint8Array.from([...head, ...new Array<number>(length).fill(7)])
      return `/ip4/93.184.216.34/tcp/4821/p2p/${base58(raw)}`
    }
    expect(relayAddressProblem(bytes([0x00, 43], 43))).toBeDefined()
    expect(relayAddressProblem(bytes([0x12, 31], 31))).toBeDefined()
    expect(relayAddressProblem(bytes([0x12, 32], 32))).toBeUndefined()
  })
})

describe('isEmptyOrRelayAddress', () => {
  it('takes the empty text, which means no relay, and a relay address, and nothing else', () => {
    expect(isEmptyOrRelayAddress('')).toBe(true)
    expect(isEmptyOrRelayAddress(GOOD[0] as string)).toBe(true)
    expect(isEmptyOrRelayAddress(' ')).toBe(false)
    expect(isEmptyOrRelayAddress('/ip4/93.184.216.34/tcp/4821')).toBe(false)
  })
})

describe('relayOptions', () => {
  it('names the relay for the node only when it is one, so a value edited into the settings file never reaches the node unchecked', () => {
    expect(relayOptions(GOOD[1] as string)).toEqual({ [RELAY_OPTION]: GOOD[1] })
    expect(relayOptions('')).toEqual({})
    expect(relayOptions('not an address')).toEqual({})
  })
})

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Base58 of `bytes`, to build ids of any shape. */
function base58 (bytes: Uint8Array): string {
  let value = 0n
  for (const byte of bytes) value = value * 256n + BigInt(byte)
  let text = ''
  while (value > 0n) {
    text = ALPHABET.charAt(Number(value % 58n)) + text
    value /= 58n
  }
  return text
}
