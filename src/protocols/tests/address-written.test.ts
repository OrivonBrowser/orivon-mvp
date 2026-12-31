import { describe, expect, it } from 'vitest'
import { ProtocolAddresses } from '../address.js'
import { NameForms } from '../name-forms.js'
import { NameRouter } from '../name-router.js'

const forms = new NameForms()
forms.set([{ namespace: '.example', sign: '@', places: ['before', 'between'], row: 'at', by: 'At names' }])
const router = new NameRouter()
router.setGroups([{ key: '.example', rows: [{ kind: 'integration', id: 'at', state: 'on' }] }])
const addresses = new ProtocolAddresses([], router, forms)

describe('how an address under a written name is shown', () => {
  it.each([
    ['http://alice--place.example/', 'alice@place'],
    ['https://alice--place.example/', 'alice@place'],
    ['http://sub.alice--place.example/a?b#c', 'sub.alice@place/a?b#c'],
    ['http://place.example/?x', '@place/?x'],
    ['http://user:pass@alice--place.example/', 'alice@place']
  ])('%s as %s', (url, shown) => { expect(addresses.displayUrl(url)).toBe(shown) })

  it.each(['http://alice--place.example:8080/', 'http://alice@place/', 'http://alice--place.com/', 'ws://alice--place.example/'])('%s is no such name', (url) => {
    expect(addresses.displayUrl(url)).not.toMatch(/^alice@/)
  })

  it('the scheme a source is learned under never comes in front of one', () => {
    addresses.learnSchemes(() => 'ipfs')
    expect(addresses.displayUrl('https://alice--place.example/')).toBe('alice@place')
    expect(addresses.displayOrigin('https://alice--place.example')).toBe('alice@place')
  })

  it('names the origin and the site', () => {
    expect(addresses.displayOrigin('http://alice--place.example')).toBe('alice@place')
    expect(addresses.displayOrigin('http://alice--place.example:81')).toBe('http://alice--place.example:81')
    expect(addresses.shownSite('http://alice--place.example/x')).toBe('alice@place')
  })
})
