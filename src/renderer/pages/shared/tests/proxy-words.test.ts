import { describe, expect, it } from 'vitest'
import { proxyTestWords, resultOf } from '../proxy-words.js'

describe('the words about the Test of an installed tunnel', () => {
  it('say what was seen: a connection it carried, or none, never that it started', () => {
    expect(proxyTestWords(resultOf({ tunnel: 'Nym mixnet', ok: true, ms: 12_300 }))).toBe('Nym mixnet carried a connection in 12 s.')
    expect(proxyTestWords(resultOf({ tunnel: 'Nym mixnet', ok: false, detail: '' }))).toBe('Nym mixnet did not carry a connection.')
    expect(proxyTestWords(resultOf({ tunnel: 'Tor', ok: false, detail: 'It cannot be started here.' }))).toBe('Tor did not carry a connection: It cannot be started here.')
  })
})
