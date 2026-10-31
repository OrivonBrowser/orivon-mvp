import { describe, expect, it } from 'vitest'
import { canonicalScoreName, developerModeNote, judgedElsewhereNote, judgedLevelCountsAt, hasListedNames, nameBinding, unusableNamesNote } from '../name-binding.js'

const KEY = 'k51qzi5uqu5d' + 'a'.repeat(40) + '1b2c3d4e5f'

describe('canonicalScoreName', () => {
  it('accepts an ENS name, a DNS host, an ipns key and an ipns DNSLink host, lowercased', () => {
    expect(canonicalScoreName('vitalik.eth')).toBe('vitalik.eth')
    expect(canonicalScoreName('Docs.IPFS.Tech')).toBe('docs.ipfs.tech')
    expect(canonicalScoreName(`ipns://${KEY}`)).toBe(`ipns://${KEY}`)
    expect(canonicalScoreName(`IPNS://${KEY.toUpperCase()}`)).toBe(`ipns://${KEY}`)
    expect(canonicalScoreName('ipns://docs.ipfs.tech')).toBe('ipns://docs.ipfs.tech')
  })

  it('refuses a single label, an IPv4 literal, a trailing dot, a scheme other than ipns, a path and spaces', () => {
    for (const text of ['localhost', '10.0.0.1', '1.2.3.4', 'example.com.', 'https://example.com', 'ipfs://example.com',
      'example.com/path', ' example.com', 'example.com:80', 'a b.eth', '-a.eth', 'a-.eth', 'a..eth', '', 'ipns://', 'ipns://localhost',
      'x.localhost', 'ipns://x.localhost', 'x.ipfs.orivon', 'ipns://x.ipfs.orivon']) {
      expect(canonicalScoreName(text), text).toBeUndefined()
    }
  })

  it('refuses a name that is not ASCII, even when lowercasing it would give ASCII letters', () => {
    expect(canonicalScoreName('b\u00fccher.example')).toBeUndefined()
    expect(canonicalScoreName(`ipns://\u212a${KEY.slice(1)}`)).toBeUndefined()
    expect(canonicalScoreName('\u212aey.eth')).toBeUndefined()
  })

  it('caps a DNS host at 253 characters, and the same for the host of an ipns name', () => {
    const label = 'a'.repeat(63)
    const host253 = `${label}.${label}.${label}.${'a'.repeat(61)}`
    expect(host253).toHaveLength(253)
    expect(canonicalScoreName(host253)).toBe(host253)
    expect(canonicalScoreName(`ipns://${host253}`)).toBe(`ipns://${host253}`)
    expect(canonicalScoreName(`${host253}a`)).toBeUndefined()
    expect(canonicalScoreName(`ipns://${host253}a`)).toBeUndefined()
    expect(canonicalScoreName(`${'a'.repeat(64)}.eth`)).toBeUndefined()
  })

  it('refuses a key that is not a k51 base36 key', () => {
    expect(canonicalScoreName('ipns://k51abc')).toBeUndefined()
    expect(canonicalScoreName(`ipns://k50${KEY.slice(3)}`)).toBeUndefined()
    expect(canonicalScoreName(`ipns://${KEY}/path`)).toBeUndefined()
  })
})

describe('nameBinding', () => {
  const names = ['vitalik.eth', `ipns://${KEY}`]

  it('lists a name the evaluation names, whatever the case it is shown in', () => {
    expect(nameBinding(names, { kind: 'name', name: 'vitalik.eth' })).toBe('listed')
    expect(nameBinding(names, { kind: 'name', name: 'Vitalik.ETH' })).toBe('listed')
    expect(nameBinding(names, { kind: 'name', name: `ipns://${KEY}` })).toBe('listed')
  })

  it('leaves a name the evaluation does not name, or that is no name, unlisted', () => {
    expect(nameBinding(names, { kind: 'name', name: 'other.eth' })).toBe('unlisted')
    expect(nameBinding(names, { kind: 'name', name: 'vitalik.eth.limo' })).toBe('unlisted')
    expect(nameBinding(names, { kind: 'name', name: 'not a name' })).toBe('unlisted')
    expect(nameBinding([], { kind: 'name', name: 'vitalik.eth' })).toBe('unlisted')
    expect(nameBinding(names, { kind: 'unnamed' })).toBe('unlisted')
  })

  it('counts the content own address and developer mode without a listed name', () => {
    expect(nameBinding([], { kind: 'own-address' })).toBe('own-address')
    expect(nameBinding(names, { kind: 'own-address' })).toBe('own-address')
    expect(nameBinding([], { kind: 'developer-mode' })).toBe('developer-mode')
  })
})

describe('judgedLevelCountsAt', () => {
  it('is false only where the name is unlisted', () => {
    expect(judgedLevelCountsAt('listed')).toBe(true)
    expect(judgedLevelCountsAt('own-address')).toBe(true)
    expect(judgedLevelCountsAt('developer-mode')).toBe(true)
    expect(judgedLevelCountsAt('unlisted')).toBe(false)
  })
})

describe('the notes', () => {
  it('names the names a provider judged the files for', () => {
    expect(judgedElsewhereNote('Attila', ['a.eth', 'b.eth']))
      .toBe('Attila judged these files for a.eth, b.eth, not for this address, so the judged level is not counted here and the level shown is what this browser observed.')
  })

  it('names the own address when the evaluation lists no name', () => {
    expect(judgedElsewhereNote('Attila', [], 'ipfs://bafy'))
      .toBe('Attila judged these files only at their own address, ipfs://bafy, so the judged level is not counted here and the level shown is what this browser observed.')
  })

  it('says the names the provider listed cannot be read here, and does not blame the manifest', () => {
    expect(unusableNamesNote('Attila'))
      .toBe('Attila judged these files for names this version of Orivon cannot read, so the judged level is not counted here and the level shown is what this browser observed.')
  })

  it('narrows a list of names to one with an entry', () => {
    expect(hasListedNames([])).toBe(false)
    expect(hasListedNames(['a.eth'])).toBe(true)
  })

  it('says why a local site counts in developer mode', () => {
    expect(developerModeNote()).toBe('Counted here because this local site runs in developer mode.')
  })
})
