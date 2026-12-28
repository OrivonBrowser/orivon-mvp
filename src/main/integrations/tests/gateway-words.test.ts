import { describe, expect, it } from 'vitest'
import { GATEWAYS_GRANT_ID, gatewayWhy, gatewaysRow } from '../gateway-words.js'

describe('the row an install question shows for the gateways a resolver lists', () => {
  it('is one row of risk 6 under the id name-gateways, naming the host and the namespace', () => {
    expect(GATEWAYS_GRANT_ID).toBe('name-gateways')
    expect(gatewaysRow([{ host: 'names.example', namespace: '.test' }])).toEqual({ risk: 7, words: 'Opens links to names.example as .test names, and replaces what any website loads from there, scripts included, with those names\' files' })
  })

  it('names every host in one row, the hosts of a namespace together', () => {
    expect(gatewaysRow([{ host: 'a.example', namespace: '.one' }, { host: 'b.example', namespace: '.one' }, { host: 'c.example', namespace: '.one' }]).words).toContain('Opens links to a.example, b.example and c.example as .one names,')
    expect(gatewaysRow([{ host: 'a.example', namespace: '.one' }, { host: 'b.example', namespace: '.two' }, { host: 'c.example', namespace: '.one' }]).words).toContain('Opens links to a.example and c.example as .one names and b.example as .two names,')
  })

  it('names a host once, though it is listed twice', () => {
    expect(gatewaysRow([{ host: 'a.example', namespace: '.one' }, { host: 'a.example', namespace: '.one' }]).words).toContain('Opens links to a.example as .one names,')
  })
})

describe('the reasons a gateway is refused', () => {
  it('say what overlaps and who lists it', () => {
    expect(gatewayWhy({ kind: 'public-suffix' })).toBe('it is a public suffix, so every site under it would be a gateway')
    expect(gatewayWhy({ kind: 'reserved', top: 'localhost' })).toBe('it is under .localhost, a top-level domain kept for special use, which its recipient would not find on the web')
    expect(gatewayWhy({ kind: 'not-a-name' })).toBe('it is not a host name the one name rule accepts (letters, digits and inner hyphens, at most nine labels, a top-level domain that starts with a letter)')
    expect(gatewayWhy({ kind: 'namespace', namespace: '.eth', by: 'the browser' })).toBe('it is under .eth, which the browser answers as names')
    expect(gatewayWhy({ kind: 'equal', by: 'Other names' })).toBe('Other names lists it already')
    expect(gatewayWhy({ kind: 'under', by: 'Other names' })).toBe('it is under a host Other names lists')
    expect(gatewayWhy({ kind: 'over', by: 'the browser' })).toBe('a host the browser lists is under it')
  })
})
