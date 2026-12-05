import { afterEach, describe, expect, it } from 'vitest'
import { CHECKED_BY_HEADER, CONTENT_ROOT_HEADER, FAILURE_HEADER, LOADED_UNDER_HEADER, VERIFIER_PAGE_HEADER } from '../../../loader/fetch/content-root.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { errorPageHeaders } from '../../../protocols/verifier-host/serve/error-pages.js'
import type { ErrorPage } from '../../../protocols/verifier-host/serve/error-pages.js'
import { claimPackageSchemes, fixtureProtocol } from '../../verifier/tests/package-claims.js'
import { readAnswer } from '../answer.js'
import type { AnswerHead } from '../answer.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const head = (init: Partial<Omit<AnswerHead, 'headers'>> & { headers?: HeadersInit } = {}): AnswerHead => ({
  status: 200, statusText: 'OK', url: 'https://vitalik.eth/x', redirected: false, method: 'GET', ...init, headers: new Headers(init.headers)
})
const verifierPage = (kind: Parameters<typeof errorPageHeaders>[0], facts?: Parameters<typeof errorPageHeaders>[1]): HeadersInit => errorPageHeaders(kind, facts)
let release: (() => void) | undefined
afterEach(() => { release?.(); release = undefined; BUILTIN_ADDRESSES.claimSchemes([]) })

describe('an answer that is the content', () => {
  it('is the head as the server sent it, with the address as the page writes it', () => {
    const answer = readAnswer(head({ statusText: 'Fine', headers: { 'content-type': 'text/plain', etag: '"a"' } }), 'content')
    expect(answer).toEqual({ kind: 'response', status: 200, statusText: 'Fine', headers: [['content-type', 'text/plain'], ['etag', '"a"']], url: 'https://vitalik.eth/x', redirected: false, checked: false, hasBody: true })
  })

  it('is checked only when the verifier says it checked the files, and only for a host the front decided content', () => {
    for (const [word, checked] of [['checked', true], ['unchecked-https', false], ['unchecked-http', false], ['anything', false]] as const) {
      expect(readAnswer(head({ headers: { [LOADED_UNDER_HEADER]: word } }), 'content'), word).toMatchObject({ kind: 'response', checked })
    }
    expect(readAnswer(head(), 'content')).toMatchObject({ checked: false })
    for (const decision of ['address', 'engine', undefined] as const) {
      expect(readAnswer(head({ headers: { [LOADED_UNDER_HEADER]: 'checked' } }), decision), String(decision)).toMatchObject({ kind: 'response', checked: false })
    }
  })

  it('names the reader whose word is the check of the bytes, decoded, only for a checked answer under the decision content', () => {
    const row = 'https://reader.example#ipfs@ipfs'
    const named = { [LOADED_UNDER_HEADER]: 'checked', [CHECKED_BY_HEADER]: encodeURIComponent(row) }
    expect(readAnswer(head({ headers: named }), 'content')).toMatchObject({ checked: true, checkedBy: row })
    expect(readAnswer(head({ headers: { [LOADED_UNDER_HEADER]: 'checked' } }), 'content')).not.toHaveProperty('checkedBy')
    expect(readAnswer(head({ headers: { ...named, [LOADED_UNDER_HEADER]: 'unchecked-https' } }), 'content')).toMatchObject({ checked: false })
    expect(readAnswer(head({ headers: { ...named, [LOADED_UNDER_HEADER]: 'unchecked-https' } }), 'content')).not.toHaveProperty('checkedBy')
    for (const decision of ['address', 'engine', undefined] as const) expect(readAnswer(head({ headers: named }), decision), String(decision)).toMatchObject({ checked: false })
  })

  it('is never checked under a reader the verifier named in a way that is no row', () => {
    for (const bad of ['%E0%A4%A', '', 'x'.repeat(513)]) {
      expect(readAnswer(head({ headers: { [LOADED_UNDER_HEADER]: 'checked', [CHECKED_BY_HEADER]: bad } }), 'content'), bad.slice(0, 12)).toMatchObject({ kind: 'response', checked: false })
    }
  })

  it('never hands on a header of the browser\'s own or a cookie, in any case, and keeps every other', () => {
    const answer = readAnswer(head({ headers: [['X-Orivon-Anything', '1'], ['x-orivon-loaded-under', 'checked'], ['Set-Cookie', 'a=1'], ['set-cookie2', 'b=2'], ['Content-Type', 'text/html'], ['x-orivonic', 'kept'], ['access-control-allow-origin', '*']] as Array<[string, string]> }), 'content')
    expect(answer).toMatchObject({ kind: 'response', headers: [['access-control-allow-origin', '*'], ['content-type', 'text/html'], ['x-orivonic', 'kept']] })
  })

  it('writes a scheme\'s address in the scheme, and a name under a top-level domain as it is', () => {
    // The IPFS package's rows claim `ipfs`, as in a running browser; the fixture claims a scheme no package serves.
    release = claimPackageSchemes(IPFS_DECLARATION, fixtureProtocol('fixproto'))
    expect(readAnswer(head({ url: `https://${CID.slice(0, 20)}.ipfs.orivon/a?b=1` }), 'content')).toMatchObject({ url: `ipfs://${CID.slice(0, 20)}/a?b=1` })
    expect(readAnswer(head({ url: `https://ipfs.orivon/${CID}/a` }), 'content')).toMatchObject({ url: `ipfs://${CID}/a` })
    expect(readAnswer(head({ url: 'https://fixproto.orivon/hello/' }), 'content')).toMatchObject({ url: 'fixproto://hello/' })
    expect(readAnswer(head({ url: 'https://vitalik.eth/x' }), 'content')).toMatchObject({ url: 'https://vitalik.eth/x' })
    expect(readAnswer(head({ url: 'https://example.com/x' }), undefined)).toMatchObject({ url: 'https://example.com/x' })
  })

  it('writes the address the function it is handed writes, so a change in how a scheme is shown reaches it', () => {
    expect(readAnswer(head(), 'content', () => 'shown://x')).toMatchObject({ url: 'shown://x' })
    expect(readAnswer(head(), 'content', () => undefined)).toMatchObject({ url: 'https://vitalik.eth/x' })
  })

  it('says it followed a redirect as the read counted them', () => {
    expect(readAnswer(head({ redirected: true }), 'content')).toMatchObject({ redirected: true })
  })

  it('has no body for a HEAD read and for status 204, 205 and 304, and one for any other', () => {
    expect(readAnswer(head({ method: 'HEAD' }), 'content')).toMatchObject({ kind: 'response', hasBody: false })
    for (const status of [204, 205, 304]) expect(readAnswer(head({ status }), undefined), String(status)).toMatchObject({ kind: 'response', status, hasBody: false })
    for (const status of [200, 206, 301, 400, 404, 500, 503]) expect(readAnswer(head({ status }), undefined), String(status)).toMatchObject({ kind: 'response', status, hasBody: true })
  })

  it('takes a status the verifier gave with no page of its own as the status it is: a refusal of the connection is no page', () => {
    expect(readAnswer(head({ status: 503, statusText: 'Service Unavailable' }), 'content')).toMatchObject({ kind: 'response', status: 503, checked: false })
  })
})

describe('a page the verifier wrote in place of content', () => {
  const KINDS: ErrorPage[] = ['not-synced', 'unverifiable', 'unavailable', 'unsupported', 'held', 'held-node', 'held-resolver', 'no-integration']

  it.each(KINDS)('is unavailable with the kind of page as its platform code: %s', (kind) => {
    expect(readAnswer(head({ status: 503, headers: verifierPage(kind) }), 'content')).toEqual({ kind: 'refused', code: 'unavailable', platformCode: kind })
  })

  it('is unavailable for the page that says a scheme opens only from a site, and for the answer to the link that asks for a source', () => {
    expect(readAnswer(head({ status: 404, headers: verifierPage('opens-only') }), 'content')).toEqual({ kind: 'refused', code: 'unavailable', platformCode: 'opens-only' })
    expect(readAnswer(head({ status: 403, headers: { [VERIFIER_PAGE_HEADER]: 'consent' } }), 'content')).toEqual({ kind: 'refused', code: 'unavailable', platformCode: 'consent' })
  })

  it('is invalid for a name the verifier called not a name', () => {
    expect(readAnswer(head({ status: 400, headers: verifierPage('invalid-name') }), 'content')).toEqual({ kind: 'refused', code: 'invalid' })
  })

  it('is a refusal whatever the head holds beside the mark, even a failure the app\'s loader reads', () => {
    expect(readAnswer(head({ status: 502, headers: { ...verifierPage('unverifiable'), [FAILURE_HEADER]: 'unverifiable', [LOADED_UNDER_HEADER]: 'checked' } }), 'content')).toEqual({ kind: 'refused', code: 'unavailable', platformCode: 'unverifiable' })
  })

  it('is unavailable with no platform code for a kind that is not a word of the verifier\'s kind: nothing arbitrary is handed to the page', () => {
    for (const odd of ['Not Found!', '../../etc', 'a'.repeat(40), '1abc', '']) {
      expect(readAnswer(head({ status: 502, headers: { [VERIFIER_PAGE_HEADER]: odd } }), 'content'), odd).toEqual({ kind: 'refused', code: 'unavailable' })
    }
  })

  it('is no mark at all for a host the front did not decide content: a web server\'s own page may carry any header', () => {
    for (const decision of ['address', 'engine', undefined] as const) {
      for (const kind of ['unavailable', 'invalid-name', 'not-found'] as const) {
        const answer = readAnswer(head({ status: 502, headers: { [VERIFIER_PAGE_HEADER]: kind, [CONTENT_ROOT_HEADER]: CID, [LOADED_UNDER_HEADER]: 'checked', 'content-type': 'text/html' } }), decision)
        expect(answer, `${String(decision)} ${kind}`).toEqual({ kind: 'response', status: 502, statusText: 'OK', headers: [['content-type', 'text/html']], url: 'https://vitalik.eth/x', redirected: false, checked: false, hasBody: true })
      }
    }
  })
})

describe('a path that is not there', () => {
  it('is an answer when the name resolved to content that holds no such path: status 404, checked, no body', () => {
    const answer = readAnswer(head({ status: 404, statusText: 'Not Found', headers: verifierPage('not-found', { servedRoot: CID, loadedUnder: 'checked' }) }), 'content')
    expect(answer).toMatchObject({ kind: 'response', status: 404, statusText: 'Not Found', checked: true, hasBody: false, url: 'https://vitalik.eth/x' })
    expect(answer.kind === 'response' && answer.headers.map(([name]) => name)).not.toContain(CONTENT_ROOT_HEADER)
  })

  it('is checked only as the root was: a 404 that says its root was not checked, or says nothing of it, is an answer that is not checked', () => {
    for (const loadedUnder of ['unchecked-https', 'unchecked-http', undefined] as const) {
      const answer = readAnswer(head({ status: 404, statusText: 'Not Found', headers: verifierPage('not-found', { servedRoot: CID, ...(loadedUnder === undefined ? {} : { loadedUnder }) }) }), 'content')
      expect(answer, String(loadedUnder)).toMatchObject({ kind: 'response', status: 404, checked: false, hasBody: false })
    }
  })

  it('is unavailable with the platform code not-found when the name has no content at all, which the same page says without the root', () => {
    expect(readAnswer(head({ status: 404, headers: verifierPage('not-found') }), 'content')).toEqual({ kind: 'refused', code: 'unavailable', platformCode: 'not-found' })
  })

  it('is a web server\'s own answer when a web server says it: its status and its body, checked false', () => {
    for (const decision of ['engine', 'address', undefined] as const) {
      expect(readAnswer(head({ status: 404, statusText: 'Not Found', url: 'https://example.com/missing', headers: { 'content-type': 'text/html' } }), decision), String(decision))
        .toEqual({ kind: 'response', status: 404, statusText: 'Not Found', headers: [['content-type', 'text/html']], url: 'https://example.com/missing', redirected: false, checked: false, hasBody: true })
    }
  })

  it('is a site\'s own 404 file when the verifier served one, with a body, checked as the file was', () => {
    const answer = readAnswer(head({ status: 404, headers: { 'content-type': 'text/html', [LOADED_UNDER_HEADER]: 'checked' } }), 'content')
    expect(answer).toMatchObject({ kind: 'response', status: 404, checked: true, hasBody: true })
  })

  it('has no body for a HEAD read of a path that is not there, and the same answer', () => {
    expect(readAnswer(head({ status: 404, method: 'HEAD', headers: verifierPage('not-found', { servedRoot: CID, loadedUnder: 'checked' }) }), 'content')).toMatchObject({ kind: 'response', status: 404, checked: true, hasBody: false })
  })
})
