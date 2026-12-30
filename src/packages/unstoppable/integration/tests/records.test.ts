// What a name's records say of its site, over the spellings the holders of real names use.
import { describe, expect, it } from 'vitest'
import { readDefault, readText } from '../../../../standards/record-reading.js'
import { answerOf, namesOnlyAServer } from '../records.js'
import type { Held } from '../records.js'

const V0 = 'QmTiqc12wo2pBsGa9XsbpavkhrjFiyuSWsKyffvZqVGtut'
const V1 = 'bafybeicp7gd7s4oljtcesmd7e6vypunw26mv3f5ass5ud7b6jrfebc4ux4'
const OTHER = 'bafybeidhkvaeyxejmszidefmsdrss4txf4glv7bjmuwf2iixfpa7mc73g4'
const KEY = 'k51qzi5uqu5dmk5wkd6nvb1uffcg2yupzjpeh6s04lginkho95o63uozvpxroc'
const SWARM = 'd1f25a870a7bb7e5d526a7623338e4e9b8399e76df8b634020d11d969594f24a'
/** What a name opens: its default, else the first record listed. Each is held to what the browser itself reads of an answer, so nothing it would refuse is ever given. */
function opens (held: Held): string | null {
  const { ownerDefault, records } = answerOf(held)
  if (ownerDefault !== null) expect(readDefault(ownerDefault.type, ownerDefault.value), ownerDefault.value).toBeDefined()
  for (const { type, value } of records) expect(readText(type, value), value).toBeDefined()
  return ownerDefault?.value ?? records[0]?.value ?? null
}
const site = (value: string): string | null => opens({ 'ipfs.html.value': value })

describe('an IPFS record', () => {
  it('is read in every spelling that names a whole site', () => {
    for (const value of [V0, V1, `${V0}/`, ` ${V0} `, `ipfs://${V0}`, `/ipfs/${V1}`, `https://ipfs.io/ipfs/${V0}`, `https://ipfs.io/ipfs/${V0}/`, `https://ipfs.io/ipfs/${V0}?filename=index.html`, `https://${V1}.ipfs.dweb.link/`]) {
      expect(site(value), value).toBe(`ipfs://${V1}`)
    }
    for (const value of [KEY, `/ipns/${KEY}`, `ipns://${KEY}`]) expect(site(value), value).toBe(`ipns://${KEY}`)
  })

  it('is none for anything else a holder or a failed tool wrote', () => {
    for (const value of ['', '[object Object]', 'Error creating new replication records', '0xE151133dd2CB26C56Bf90e27266D42d08352397f', 'CNAME', '97universe.nft', `https://ipfs.io/ipfs/${V0}/5669`, `${V0}${V0}`, 'ipfs://']) {
      expect(site(value), value).toBeNull()
    }
  })

  it('is the newer key\'s where both are set, and the older one\'s when the newer names nothing', () => {
    expect(opens({ 'dweb.ipfs.hash': OTHER, 'ipfs.html.value': V0 })).toBe(`ipfs://${OTHER}`)
    expect(opens({ 'dweb.ipfs.hash': 'undefined', 'ipfs.html.value': V0 })).toBe(`ipfs://${V1}`)
  })
})

describe('a name with more than one protocol', () => {
  it('opens Swarm first and lists the rest, unless its holder prefers another', () => {
    const both = { 'dweb.bzz.hash': SWARM, 'dweb.ipfs.hash': V0 }
    expect(answerOf(both)).toEqual({ ownerDefault: { type: 'bzz', value: `bzz://${SWARM}` }, records: [{ type: 'ipfs', value: `ipfs://${V1}` }] })
    expect(answerOf({ ...both, 'browser.preferred_protocols': '["ipfs"]' })).toEqual({ ownerDefault: { type: 'ipfs', value: `ipfs://${V1}` }, records: [{ type: 'bzz', value: `bzz://${SWARM}` }] })
    expect(opens({ ...both, 'browser.preferred_protocols': 'not json' })).toBe(`bzz://${SWARM}`)
    expect(opens({ ...both, 'browser.preferred_protocols': '["https","ipfs"]' })).toBe(`ipfs://${V1}`)
  })

  it('lists an IPNS key under the type the standard has for it', () => {
    expect(answerOf({ 'dweb.bzz.hash': SWARM, 'ipfs.html.value': KEY }).records).toEqual([{ type: 'ipfs', value: `ipns://${KEY}` }])
  })
})

describe('where a name forwards to', () => {
  it('is used only when it names no content', () => {
    expect(opens({ 'ipfs.html.value': V0, 'browser.redirect_url': 'https://example.com/' })).toBe(`ipfs://${V1}`)
    expect(answerOf({ 'ipfs.html.value': V0, 'browser.redirect_url': 'https://example.com/' }).records).toEqual([])
    expect(answerOf({ 'browser.redirect_url': 'https://example.com/home.html' })).toEqual({ ownerDefault: null, records: [{ type: 'https', value: 'https://example.com/home.html' }] })
    expect(answerOf({ 'browser.redirect_url': 'http://www.georgedowd.com' })).toEqual({ ownerDefault: null, records: [{ type: 'http', value: 'http://www.georgedowd.com/' }] })
  })

  it('is the newer key\'s, and a bare domain in the older one is a web address', () => {
    expect(opens({ 'browser.redirect_url': 'https://new.example/', 'ipfs.redirect_domain.value': 'https://old.example/' })).toBe('https://new.example/')
    expect(opens({ 'ipfs.redirect_domain.value': 'ainita.net' })).toBe('https://ainita.net/')
  })

  it('is the content itself when it is a gateway\'s address of some', () => {
    expect(opens({ 'ipfs.redirect_domain.value': `https://somebody.mypinata.cloud/ipfs/${V0}` })).toBe(`ipfs://${V1}`)
  })

  it('is nowhere for a name no DNS serves, a host alone or another kind of link', () => {
    for (const value of ['comfycouch.crypto', 'https://www.pixelgods.crypto/', 'localhost', 'mdppokecollector', 'javascript:alert(1)', 'mailto:a@example.com', 'ftp://example.com/', 'https://user:pass@example.com/']) {
      expect(opens({ 'browser.redirect_url': value }), value).toBeNull()
    }
  })
})

describe('a name that names only a server', () => {
  it('is told from one that says nothing of a site', () => {
    expect(namesOnlyAServer({ 'dns.A': '["10.0.0.1"]' })).toBe(true)
    expect(namesOnlyAServer({ 'dns.CNAME': '["example.com."]' })).toBe(true)
    expect(namesOnlyAServer({ 'dns.A': '[]' })).toBe(false)
    expect(namesOnlyAServer({})).toBe(false)
  })
})
