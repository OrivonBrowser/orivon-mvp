import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { isOrivonAddress, loadErrorProblem, mayBeOrivonsFailure } from '../load-error-report.js'
import { isTunnelRefusal, isWorded, loadErrorText } from '../load-error-text.js'
import type { LoadRefusal } from '../../route/load-refusals.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'

// An `ipfs://`, `ipns://` or `bzz://` address is one Orivon resolves itself while the packages' claims are in the address table.
beforeEach(() => { routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { routeNothing(); releaseSchemes() })

const fails = (code: number, url: string, refusal?: LoadRefusal): boolean => mayBeOrivonsFailure({ code, url, refusal })

describe('which load failures may be Orivon\'s', () => {
  it('leaves an ordinary unreachable web site to the site, for every code the sheet has words for', () => {
    for (const code of [-6, -7, -10, -20, -21, -100, -101, -102, -104, -105, -106, -107, -109, -113, -118, -137, -300, -310, -320, -324]) {
      expect(isWorded(code), String(code)).toBe(true)
      expect(fails(code, 'https://news.example/story?id=1'), String(code)).toBe(false)
      expect(fails(code, 'http://127.0.0.1:8080/'), String(code)).toBe(false)
    }
  })

  it('offers the report for a code the table has no words for, so the sheet says only that something went wrong', () => {
    expect(isWorded(-999)).toBe(false)
    expect(loadErrorText(-999).title).toBe('This page couldn\'t be loaded')
    expect(fails(-999, 'https://news.example/')).toBe(true)
    expect(fails(-2, 'https://news.example/')).toBe(true)
  })

  it('offers the report when the tunnel did not carry the page, whatever the site', () => {
    for (const code of [-111, -130]) {
      expect(isTunnelRefusal(code), String(code)).toBe(true)
      expect(fails(code, 'https://news.example/'), String(code)).toBe(true)
    }
    expect(isTunnelRefusal(-105)).toBe(false)
  })

  it('stays out of a connection the proxy of the tunnel answered for the site, which is the site\'s to fix and the sheet says so', () => {
    for (const bridge of ['site-refused', 'site-unreachable']) {
      for (const code of [-111, -130]) expect(mayBeOrivonsFailure({ code, url: 'https://news.example/', bridge }), `${bridge} ${String(code)}`).toBe(false)
    }
    expect(mayBeOrivonsFailure({ code: -111, url: 'https://news.example/' }), 'with no word the tunnel is still the suspect').toBe(true)
  })

  it('offers the report for an address Orivon resolves itself, even for a code that is a site\'s usual', () => {
    for (const url of ['https://vitalik.eth/', 'http://vitalik.eth/path?q=1', 'https://abc.ipfs.orivon/', 'https://sub.name.eth/', 'ipfs://abc/', 'ipns://name/', 'bzz://abc/', 'orivon://settings', 'orivon://nothing-here']) {
      expect(fails(-105, url), url).toBe(true)
    }
  })

  it('leaves alone an address that only looks like one of Orivon\'s', () => {
    for (const url of ['https://eth.example/', 'https://ethereum.org/', 'https://notorivon.example/', 'https://ipfs.example/', 'http://x.eth.limo/', 'file:///home/u/a.html', 'ftp://files.example/', 'magnet:?xt=urn:btih:abc', 'not a url', '']) {
      expect(fails(-105, url), url).toBe(false)
    }
  })

  it('stays out of a load cancelled for being a name under a found domain, which the sheet explains as a tunnel setting', () => {
    for (const refusal of ['found-proxy', 'found-tunnel', 'found-off'] as const) {
      expect(fails(-20, 'http://abc.tunnelled/', refusal), refusal).toBe(false)
      expect(fails(-999, 'https://abc.eth/', refusal), refusal).toBe(false)
    }
  })

  it('stays out of a name Orivon refused to open because of the system\'s proxy or the scheme, which the sheet explains as a setting', () => {
    for (const refusal of ['would-see', 'unsure', 'plain', 'sign-in'] as const) {
      expect(fails(-20, 'https://vitalik.eth/', refusal), refusal).toBe(false)
      expect(fails(-999, 'https://vitalik.eth/', refusal), refusal).toBe(false)
    }
  })

  it('tells an address of Orivon\'s from a web site\'s', () => {
    expect(isOrivonAddress('https://vitalik.eth/')).toBe(true)
    expect(isOrivonAddress('https://example.com/')).toBe(false)
  })
})

describe('the failure noted for a load error', () => {
  const text = loadErrorText(-105)

  it('carries the sheet\'s words, the error\'s name as the code, and only the origin and the error in the detail', () => {
    expect(loadErrorProblem(text, { code: -105, name: 'ERR_NAME_NOT_RESOLVED', url: 'https://a.ipfs.orivon/deep/path?secret=1#x' }, false)).toEqual({
      area: 'load',
      summary: 'This site can\'t be reached: No server answers to this name. Check the address for a typing mistake.',
      code: 'ERR_NAME_NOT_RESOLVED',
      detail: 'https://a.ipfs.orivon ERR_NAME_NOT_RESOLVED (-105)'
    })
  })

  it('has the code of the number when Chromium named nothing, and a bare scheme and host for an address that is no web origin', () => {
    expect(loadErrorProblem(text, { code: -999, name: '', url: 'ipfs://abc/deep/path?x=1' }, false)).toMatchObject({ code: 'net:-999', detail: 'ipfs://abc error (-999)' })
    expect(loadErrorProblem(text, { code: -105, name: '', url: 'orivon://settings/privacy' }, false).detail).toBe('orivon://settings error (-105)')
  })

  it('names no site in the detail in a private session', () => {
    expect(loadErrorProblem(text, { code: -105, name: 'ERR_NAME_NOT_RESOLVED', url: 'https://a.ipfs.orivon/deep' }, true).detail).toBe('(private window) ERR_NAME_NOT_RESOLVED (-105)')
  })

  it('names no site in the summary: the words are the table\'s, never the address', () => {
    const { summary } = loadErrorProblem(loadErrorText(-999), { code: -999, name: 'ERR_UNEXPECTED', url: 'https://secret-site.example/' }, false)
    expect(summary).toBe('This page couldn\'t be loaded: Something went wrong while loading it. Trying again may help.')
  })
})

describe('an address Orivon resolves itself, read from the table when the load fails', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is a name of a top-level domain a resolver put on the integration path, and no other once the engine takes it', () => {
    expect(isOrivonAddress('https://shop.ox/')).toBe(false)
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(isOrivonAddress('https://shop.ox/a')).toBe(true)
    expect(fails(-105, 'https://shop.ox/')).toBe(true)
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }])
    expect(isOrivonAddress('https://shop.ox/')).toBe(false)
  })
})
