import { describe, expect, it } from 'vitest'
import type { OnHeadersReceivedListenerDetails } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { ResponseHeadersResult } from '../../sessions/web-request-owner.js'
import { defaultSessionGrantedOriginCsp } from '../granted-origin-csp.js'

// What a granted-without-install origin's document is told it may load as media, from the real policy builder over the
// grants the origin holds (granted-origin-csp.test.ts fakes the builder and covers the handler's routing). A page that
// plays video from a CDN host whose name changes on every request is refused here exactly as an installed copy is.

const ORIGIN = 'http://127.0.0.1:8877'
const SEED: ResponseHeadersResult = { responseHeaders: {} }

const STREAMING_HOSTS = ['www.youtube.com:443', 'i.ytimg.com:443', 'inv.nadeko.net:443']
const STREAMING_SOURCES = ['https://www.youtube.com:443', 'https://i.ytimg.com:443', 'https://inv.nadeko.net:443']

const HTTPS_GRANT = { capability: 'https.connect', patterns: STREAMING_HOSTS }
const FS_GRANT = { capability: 'fs', patterns: [] }

function document (): OnHeadersReceivedListenerDetails {
  return {
    id: 1,
    url: `${ORIGIN}/`,
    method: 'GET',
    resourceType: 'mainFrame',
    referrer: '',
    timestamp: 0,
    statusLine: 'HTTP/1.1 200 OK',
    statusCode: 200,
    responseHeaders: { 'Content-Type': ['text/html'] }
  }
}

function brokerHolding (grants: ReadonlyArray<{ capability: string, patterns: readonly string[] }>): Broker {
  return { app: { hasGrantsSync: () => true, grants: async () => grants, manifest: async () => ({}) } } as unknown as Broker
}

/** One directive's sources in the policy the handler appended to the document, or undefined when it sets none. */
async function directiveOf (grants: ReadonlyArray<{ capability: string, patterns: readonly string[] }>, name: string): Promise<string[] | undefined> {
  const result = await defaultSessionGrantedOriginCsp(brokerHolding(grants))(document(), SEED)
  const policy = result.responseHeaders['Content-Security-Policy']?.[0] ?? ''
  for (const part of policy.split(';')) {
    const [directiveName, ...sources] = part.trim().split(/\s+/)
    if (directiveName === name) return sources
  }
  return undefined
}

describe('the media-src a granted origin\'s document gets', () => {
  it('names the hosts of its https.connect grant and the local schemes, and nothing else', async () => {
    expect(await directiveOf([HTTPS_GRANT], 'media-src')).toEqual(["'self'", 'data:', 'blob:', ...STREAMING_SOURCES])
  })

  it('adds the app-file scheme only for a page that holds an fs grant', async () => {
    expect(await directiveOf([HTTPS_GRANT, FS_GRANT], 'media-src')).toEqual(["'self'", 'data:', 'blob:', 'orivon-file:', ...STREAMING_SOURCES])
  })

  it('gives a CDN host that is granted nowhere no source: no wildcard, and no scheme that spans every host', async () => {
    const sources = (await directiveOf([HTTPS_GRANT, FS_GRANT], 'media-src')) ?? []
    expect(sources.filter((source) => source.includes('*') || source === 'https:' || source === 'http:')).toEqual([])
    expect(sources.some((source) => source.includes('googlevideo'))).toBe(false)
  })

  it('is the same list connect-src gets for the reach directives, so a stream the page cannot load as media it cannot fetch either', async () => {
    const connect = (await directiveOf([HTTPS_GRANT], 'connect-src')) ?? []
    expect(connect).toEqual(expect.arrayContaining(STREAMING_SOURCES))
    expect(connect).toEqual(["'self'", 'data:', 'blob:', ...STREAMING_SOURCES])
  })

  it('is the local schemes alone for a page whose grants name no host', async () => {
    expect(await directiveOf([FS_GRANT], 'media-src')).toEqual(["'self'", 'data:', 'blob:', 'orivon-file:'])
  })
})
