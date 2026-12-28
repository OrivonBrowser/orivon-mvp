// The addresses the copy is checked with are ordinary ones: Chromium's own answer comes from a session on the system's config,
// which would hand a name the verifier serves to any script the system names.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NAME_ROUTER } from '../../../../protocols/name-router.js'
import { namesVerifierHost } from '../../verifier-name-guard.js'
import { ADDRESS_CANARIES, BASE_CANARIES, baseCanaries, exceptionCanaries } from '../canaries.js'

beforeAll(() => { NAME_ROUTER.setGroups([{ key: 'eth', rows: [{ kind: 'integration', id: 'ens', state: 'on' }] }]) })
afterAll(() => { NAME_ROUTER.setGroups([]) })

describe('the addresses the copy is checked with', () => {
  it('are two ordinary sites and up to three the exceptions cover', () => {
    expect(BASE_CANARIES).toEqual(['https://example.com/', 'http://example.com/'])
    expect(exceptionCanaries(['localhost', '*.corp.test', '.lan.test', 'intranet.test', '10.1.2.3', '10.4.0.0/16', 'extra.test'])).toEqual(['https://probe.corp.test/', 'https://probe.lan.test/', 'https://intranet.test/'])
  })

  it('never name a host the verifier serves, whatever way an exception covers it, so no routed name is put to Chromium\'s own session', () => {
    const covering = ['*.eth', '.eth', '*.eth.', '*eth', 'name.eth', '*.ipfs.orivon', 'ipfs.orivon', '.orivon', '*.orivon.', 'x.bzz.orivon']
    expect(exceptionCanaries(covering)).toEqual([])
    for (const exception of covering) expect(exceptionCanaries([exception]), exception).toEqual([])
  })

  it('keep an ordinary exception that sits beside one for a routed suffix, and count only the ordinary ones towards the most', () => {
    expect(exceptionCanaries(['*.eth', '*.a.test', '.eth', '*.b.test', 'c.test', 'd.test'])).toEqual(['https://probe.a.test/', 'https://probe.b.test/', 'https://c.test/'])
  })

  it('never hold a name the verifier serves, among any made from exceptions of every shape', () => {
    const shapes = ['*.eth', '.eth.', '*.corp.test', 'eth.example', 'ethereum.test', '*.eth.example.com', 'notorivon', '*.notorivon']
    for (const url of [...BASE_CANARIES, ...exceptionCanaries(shapes)]) expect(namesVerifierHost(url), url).toBe(false)
  })
})

describe('the addresses a composed script is checked with', () => {
  const COMPUTER_ONLY = (host: string): boolean => !host.endsWith('.com') && !host.endsWith('.sol')

  it('are the documentation address where the script would answer for the ordinary sites', () => {
    expect(baseCanaries()).toEqual(BASE_CANARIES)
    expect(baseCanaries(() => true)).toEqual(BASE_CANARIES)
    expect(baseCanaries(COMPUTER_ONLY)).toEqual(ADDRESS_CANARIES)
    expect(ADDRESS_CANARIES.map((url) => new URL(url).hostname)).toEqual(['192.0.2.1', '192.0.2.1'])
  })

  it('leave out an exception whose address the script answers itself', () => {
    expect(exceptionCanaries(['*.a.sol', '*.b.test', 'c.com', '10.0.0.1'], { leftToComputer: COMPUTER_ONLY })).toEqual(['https://probe.b.test/', 'https://10.0.0.1/'])
  })

  it('add one address just outside each exception that names a domain or a block, and only when asked', () => {
    expect(exceptionCanaries(['*.corp.test', 'intranet.test', '10.0.0.0/8', '192.168.1.1', '1.2.3.0/24'], { misses: true })).toEqual([
      'https://probe.corp.test/', 'https://intranet.test/', 'https://10.0.0.0/',
      'https://probe.xcorp.test/', 'https://xintranet.test/', 'https://11.0.0.0/'
    ])
    expect(exceptionCanaries(['*.corp.test', '10.0.0.0/8'])).toEqual(['https://probe.corp.test/', 'https://10.0.0.0/'])
  })

  it('name the neighbour of an address by flipping the last bit of the prefix', () => {
    expect(exceptionCanaries(['192.168.1.1'], { misses: true })).toEqual(['https://192.168.1.1/', 'https://192.168.1.0/'])
    expect(exceptionCanaries(['192.168.0.0/16'], { misses: true })).toEqual(['https://192.168.0.0/', 'https://192.169.0.0/'])
    expect(exceptionCanaries(['192.168.1.1/0'], { misses: true })).toEqual(['https://192.168.1.1/'])
  })

  it('leave out a neighbour that Chromium sends direct before it reads a list, and the exceptions that are loopback or link-local', () => {
    expect(exceptionCanaries(['1.2.3.4/8'], { misses: true })).toEqual(['https://1.2.3.4/'])
    expect(exceptionCanaries(['127.0.0.1', '169.254.1.1', '0.0.0.0/8', '300.1.1.1', '10.0.0.1/33'], { misses: true })).toEqual([])
  })

  it('never hold a name the verifier serves, among the misses too', () => {
    for (const url of exceptionCanaries(['*.eth', 'x.orivon', '*.corp.test'], { misses: true, leftToComputer: () => true })) expect(namesVerifierHost(url), url).toBe(false)
  })
})
