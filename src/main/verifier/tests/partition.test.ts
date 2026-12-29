import { describe, expect, it } from 'vitest'
import { originOf, requestPartition, shellReadPartition, withHeader, withLoadChoice, withNavigation, withoutHttpCache, withPartition } from '../partition.js'

describe('requestPartition', () => {
  it('gives a top-level navigation the partition of the page it opens', () => {
    expect(requestPartition({ url: 'https://secret.eth/', resourceType: 'mainFrame', topUrl: 'https://news.example/' })).toBe('https://secret.eth')
  })

  it("gives every other request its top-level page's partition, frames and images alike", () => {
    for (const resourceType of ['subFrame', 'image', 'script', 'xhr', 'other']) {
      expect(requestPartition({ url: 'https://secret.eth/x.png', resourceType, topUrl: 'https://tracker.example/page?q=1' })).toBe('https://tracker.example')
    }
  })

  it('gives none when there is no top-level page with an origin, so the request shares nothing', () => {
    expect(requestPartition({ url: 'https://a.eth/', resourceType: 'xhr', topUrl: undefined })).toBeUndefined()
    expect(requestPartition({ url: 'https://a.eth/', resourceType: 'image', topUrl: 'about:blank' })).toBeUndefined()
    expect(requestPartition({ url: 'https://a.eth/', resourceType: 'image', topUrl: 'file:///home/x/index.html' })).toBeUndefined()
  })
})

describe('withLoadChoice, for a tab in the scope of a scheme a site serves for itself', () => {
  it('stamps the scope token, in the lower case the verifier reads, replacing whatever the page sent', () => {
    expect(withLoadChoice({ Accept: '*/*', 'X-Orivon-Protocol-Scope': 'guess' }, { crossCheck: false, scope: 'tokentokentokentokento' })).toEqual({ Accept: '*/*', 'x-orivon-protocol-scope': 'tokentokentokentokento' })
  })

  it('strips a token a page set when the request is in no scope, so no page can put itself in one', () => {
    expect(withLoadChoice({ Accept: '*/*', 'x-orivon-protocol-scope': 'tokentokentokentokento' }, { crossCheck: false })).toEqual({ Accept: '*/*' })
    expect(withLoadChoice({ 'X-ORIVON-PROTOCOL-SCOPE': 'x' }, { from: 'https', crossCheck: true })).toEqual({ 'x-orivon-load-from': 'https', 'x-orivon-cross-check': '1' })
  })
})

describe('originOf', () => {
  it('is the origin of an address, and undefined for one with none', () => {
    expect(originOf('https://app.ipfs.orivon/a/b.js?x=1')).toBe('https://app.ipfs.orivon')
    expect(originOf('data:text/plain,hello')).toBeUndefined()
    expect(originOf('not a url')).toBeUndefined()
  })
})

describe('withoutHttpCache', () => {
  it('adds the condition the HTTP cache passes through, replacing one the page set in any case', () => {
    expect(withoutHttpCache({ Accept: '*/*' })).toEqual({ Accept: '*/*', 'If-Match': '*' })
    expect(withoutHttpCache({ 'if-match': '"abc"', Accept: '*/*' })).toEqual({ Accept: '*/*', 'If-Match': '*' })
  })
})

describe('withPartition', () => {
  it('replaces whatever the page sent, in any case, with the partition', () => {
    expect(withPartition({ Accept: '*/*', 'X-Orivon-Partition': 'https://victim.example' }, 'x-orivon-partition', 'https://tracker.example'))
      .toEqual({ Accept: '*/*', 'x-orivon-partition': 'https://tracker.example' })
  })

  it('removes it when there is no partition', () => {
    expect(withPartition({ 'x-orivon-partition': 'https://victim.example' }, 'x-orivon-partition', undefined)).toEqual({})
  })
})

describe('withHeader', () => {
  it('sets the header, in the lower case the verifier reads, whatever case the page used', () => {
    expect(withHeader({ 'X-Orivon-Load-From': 'http', accept: '*/*' }, 'x-orivon-load-from', 'ipfs-node')).toEqual({ accept: '*/*', 'x-orivon-load-from': 'ipfs-node' })
  })

  it('removes the header when there is no value', () => {
    expect(withHeader({ 'X-ORIVON-LOAD-FROM': 'http', accept: '*/*' }, 'x-orivon-load-from', undefined)).toEqual({ accept: '*/*' })
  })
})

describe('withLoadChoice', () => {
  it("stamps the person's choice for the site, replacing whatever the page sent", () => {
    const forged = { Accept: '*/*', 'X-Orivon-Load-From': 'http', 'x-orivon-cross-check': '0' }
    expect(withLoadChoice(forged, { from: 'swarm-node', crossCheck: true })).toEqual({ Accept: '*/*', 'x-orivon-load-from': 'swarm-node', 'x-orivon-cross-check': '1' })
  })

  it('strips both headers from a request of a site with no choice, so a page cannot choose for itself', () => {
    const forged = { Accept: '*/*', 'X-Orivon-Load-From': 'http', 'X-Orivon-Cross-Check': '1' }
    expect(withLoadChoice(forged, { crossCheck: false })).toEqual({ Accept: '*/*' })
  })

  it('stamps the cross-check alone when only that was chosen', () => {
    expect(withLoadChoice({}, { crossCheck: true })).toEqual({ 'x-orivon-cross-check': '1' })
  })

  it('stamps the hold from the store, and strips one a page set when the store has none', () => {
    expect(withLoadChoice({ Accept: '*/*' }, { crossCheck: false, holdUnchecked: ['http'] })).toEqual({ Accept: '*/*', 'x-orivon-hold-unchecked': 'http' })
    expect(withLoadChoice({ Accept: '*/*', 'X-Orivon-Hold-Unchecked': '1' }, { crossCheck: false })).toEqual({ Accept: '*/*' })
    expect(withLoadChoice({ 'x-orivon-hold-unchecked': 'http' }, { from: 'https', crossCheck: true, holdUnchecked: ['https', 'http'] })).toEqual({ 'x-orivon-load-from': 'https', 'x-orivon-cross-check': '1', 'x-orivon-hold-unchecked': 'https,http' })
  })
})

describe('withLoadChoice, for a site that keeps data', () => {
  it('stamps the mark, and strips one a page set when the store has none', () => {
    expect(withLoadChoice({ Accept: '*/*' }, { crossCheck: false, holdsSiteData: true })).toEqual({ Accept: '*/*', 'x-orivon-site-data': '1' })
    expect(withLoadChoice({ Accept: '*/*', 'X-Orivon-Site-Data': '1' }, { crossCheck: false })).toEqual({ Accept: '*/*' })
    expect(withLoadChoice({}, { crossCheck: false, holdUnchecked: ['http'], holdsSiteData: true })).toEqual({ 'x-orivon-hold-unchecked': 'http', 'x-orivon-site-data': '1' })
  })
})

describe('originOf', () => {
  it('is the origin of the URL a request is for, or undefined for one that has none', () => {
    expect(originOf('https://framed.eth/a/b?c=1')).toBe('https://framed.eth')
    expect(originOf('not a url')).toBeUndefined()
    expect(originOf('data:text/html,x')).toBeUndefined()
  })
})

describe('withNavigation', () => {
  it('reads the mark as a page load only when it carries the shell\'s secret, and strips any other value', () => {
    expect(withNavigation({ Accept: '*/*', 'x-orivon-navigation': 'run-secret' }, 'x-orivon-navigation', 'run-secret')).toEqual({ Accept: '*/*', 'x-orivon-navigation': '1' })
    expect(withNavigation({ Accept: '*/*', 'X-Orivon-Navigation': '1' }, 'x-orivon-navigation', 'run-secret')).toEqual({ Accept: '*/*' })
    expect(withNavigation({ Accept: '*/*' }, 'x-orivon-navigation', 'run-secret')).toEqual({ Accept: '*/*' })
  })
})

describe('shellReadPartition', () => {
  const HEADER = 'x-orivon-fetch-partition'

  it('reads the partition after the run secret, whatever case the header name comes in', () => {
    expect(shellReadPartition({ [HEADER]: 'run-secret https://caller.eth' }, HEADER, 'run-secret')).toBe('https://caller.eth')
    expect(shellReadPartition({ 'X-Orivon-Fetch-Partition': 'run-secret https://caller.example:8443' }, HEADER, 'run-secret')).toBe('https://caller.example:8443')
  })

  it('reads none for another secret, for no secret, for a secret that merely starts the value, and for no header', () => {
    expect(shellReadPartition({ [HEADER]: 'guess https://caller.eth' }, HEADER, 'run-secret')).toBeUndefined()
    expect(shellReadPartition({ [HEADER]: 'https://caller.eth' }, HEADER, 'run-secret')).toBeUndefined()
    expect(shellReadPartition({ [HEADER]: 'run-secretX https://caller.eth' }, HEADER, 'run-secret')).toBeUndefined()
    expect(shellReadPartition({ [HEADER]: 'run-secret' }, HEADER, 'run-secret')).toBeUndefined()
    expect(shellReadPartition({ Accept: '*/*' }, HEADER, 'run-secret')).toBeUndefined()
  })

  it('reads none when what follows the secret is not an origin, so only a partition requestPartition could have made is ever stamped', () => {
    for (const named of ['not an origin', 'https://caller.eth/path', 'https://caller.eth ', 'https://caller.eth https://other.eth', 'about:blank', '', 'null']) {
      expect(shellReadPartition({ [HEADER]: `run-secret ${named}` }, HEADER, 'run-secret'), named).toBeUndefined()
    }
  })

  it('reads none when the header is there twice, since which one the shell wrote cannot be told', () => {
    expect(shellReadPartition({ [HEADER]: 'run-secret https://caller.eth', 'X-Orivon-Fetch-Partition': 'run-secret https://other.eth' }, HEADER, 'run-secret')).toBeUndefined()
  })
})
