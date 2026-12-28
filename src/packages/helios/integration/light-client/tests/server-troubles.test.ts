import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../../../protocols/resolution/records.js'
import { ServerTroubles, serverTroublesOf, withServerTroubles } from '../server-troubles.js'

const MEV = 'https://rpc.mevblocker.io'
const PUBLIC = 'https://ethereum-rpc.publicnode.com'
const DRPC = 'https://eth.drpc.org'

describe('ServerTroubles', () => {
  it('names each server and its trouble, a rate limit first, then an outage, then a refusal that is the same each time', () => {
    const troubles = new ServerTroubles()
    const watch = troubles.watch()
    troubles.heard(PUBLIC, 'answered 403')
    troubles.heard(DRPC, 'could not be reached (ERR_CONNECTION_REFUSED)')
    troubles.heard(MEV, 'answered 429')
    expect(watch.troubles()).toBe('rpc.mevblocker.io answered 429; eth.drpc.org could not be reached (ERR_CONNECTION_REFUSED); ethereum-rpc.publicnode.com answered 403')
    watch.stop()
  })

  it('says each trouble of a server once, the most telling first, and shows an address as every line of the log does', () => {
    const troubles = new ServerTroubles()
    const watch = troubles.watch()
    const keyed = 'https://mainnet.example.org/v3/0123456789abcdef0123'
    for (const problem of ['answered 403', 'answered 429', 'answered 403', 'answered a JSON-RPC error (code -32602)']) troubles.heard(keyed, problem)
    expect(watch.troubles()).toBe('mainnet.example.org/•••• answered 429, answered 403, answered a JSON-RPC error (code -32602)')
    expect(watch.troubles()).not.toContain('0123456789abcdef')
    watch.stop()
  })

  it('says nothing of a server that answered, nor of a read in which none was in trouble', () => {
    const troubles = new ServerTroubles()
    const watch = troubles.watch()
    troubles.heard(MEV, undefined)
    expect(watch.troubles()).toBeUndefined()
    watch.stop()
  })

  it('tells a read only of what was heard while it ran', () => {
    const troubles = new ServerTroubles()
    troubles.heard(MEV, 'answered 429')
    const early = troubles.watch()
    troubles.heard(PUBLIC, 'answered 403')
    const late = troubles.watch()
    troubles.heard(DRPC, 'did not answer in time')
    early.stop()
    troubles.heard(MEV, 'answered 503')
    expect(early.troubles()).toBe('eth.drpc.org did not answer in time; ethereum-rpc.publicnode.com answered 403')
    expect(late.troubles()).toBe('eth.drpc.org did not answer in time; rpc.mevblocker.io answered 503')
    late.stop()
  })
})

describe('what a failed read carries of its servers', () => {
  it('marks the error, whichever kind it is, and is read again along its causes', () => {
    const marked = withServerTroubles(new ResolutionError('unavailable', 'x'), 'a.rpc answered 429')
    expect(serverTroublesOf(marked)).toBe('a.rpc answered 429')
    expect(serverTroublesOf(new Error('wrapped', { cause: marked }))).toBe('a.rpc answered 429')
    expect(serverTroublesOf(new Error('plain'))).toBeUndefined()
  })

  it('leaves an error alone when no server was in trouble, and anything that is not an object', () => {
    const plain = new Error('x')
    expect(withServerTroubles(plain, undefined)).toBe(plain)
    expect(serverTroublesOf(plain)).toBeUndefined()
    expect(withServerTroubles('text', 'a.rpc answered 429')).toBe('text')
  })
})
