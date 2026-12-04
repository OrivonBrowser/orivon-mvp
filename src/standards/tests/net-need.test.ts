import { describe, expect, it } from 'vitest'
import { MAX_NET_SERVER, NET_GRANT_PREFIX, declaredNet, netGrantId, parseNetServer, reachOf, serverOfNetGrant } from '../net-need.js'

describe('parseNetServer', () => {
  it('gives the host and port of a name with a port, and nothing for anything else', () => {
    expect(parseNetServer('rpc.mainnet.ethstorage.io:9545')).toEqual({ host: 'rpc.mainnet.ethstorage.io', port: 9545 })
    expect(parseNetServer('a.b:1')).toEqual({ host: 'a.b', port: 1 })
    expect(parseNetServer('a.b:65535')?.port).toBe(65535)
    for (const bad of ['a.b:65536', 'a.b:0', 'a.b', 'localhost:80', '1.2.3.4:80', '[::1]:80', '*.b:80', 'A.b:80', 'a.b:080', '']) expect(parseNetServer(bad), bad).toBeUndefined()
  })

  it('holds a server to the length a grant id has room for', () => {
    const longest = `${'a'.repeat(56)}.${'b'.repeat(56)}.cc:443`
    expect(longest).toHaveLength(MAX_NET_SERVER)
    expect(parseNetServer(longest)).toBeDefined()
    expect(parseNetServer(`${'a'.repeat(56)}.${'b'.repeat(56)}.ccc:443`)).toBeUndefined()
    expect(netGrantId(longest).length).toBeLessThanOrEqual(128)
  })
})

describe('the id of the grant of a server', () => {
  it('names the server, and only a server', () => {
    expect(netGrantId('a.b:443')).toBe('net:a.b:443')
    expect(serverOfNetGrant('net:a.b:443')).toBe('a.b:443')
    for (const other of ['background', 'hid', 'protocol', 'net:', 'net:a.b', 'net:*:443', 'NET:a.b:443']) expect(serverOfNetGrant(other), other).toBeUndefined()
  })
})

describe('how far a protocol reaches by its declaration', () => {
  it('is every public server with no list, only the named ones with a list, and none with an empty list', () => {
    expect(reachOf(undefined)).toBe('any')
    expect(reachOf([{ server: 'a.b:443' }])).toBe('named')
    expect(reachOf([])).toBe('none')
  })
})

describe('the servers a declaration lists', () => {
  const need = [{ server: 'a.b:443', why: 'Reads.' }]

  it('is the `net` of every type that opens connections, even an empty list, and nothing for a type that does not', () => {
    expect(declaredNet({ type: 'network-node', id: 'n', name: 'N', codes: ['BTC_NET_0_1'], net: need })).toEqual(need)
    expect(declaredNet({ type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'], net: [] })).toEqual([])
    expect(declaredNet({ type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], net: need })).toEqual(need)
    expect(declaredNet({ type: 'protocol', id: 'p', name: 'P', schemes: ['pp'], net: need })).toEqual(need)
    expect(declaredNet({ type: 'network-node', id: 'n', name: 'N', codes: ['BTC_NET_0_1'] })).toBeUndefined()
    expect(declaredNet({ type: 'dashboard', id: 'h', name: 'H' })).toBeUndefined()
  })
})
