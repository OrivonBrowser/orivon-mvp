// A failure of a read for a principal's code echoes words a page chose (the path) or a source sent, and main refuses a whole reply
// whose reason is longer than a source message may be: the host clips every reason where it makes one.

import { describe, expect, it } from 'vitest'
import { GatewaysOffered, ResolutionError } from '../../../protocols/resolution/records.js'
import { codeFailure, readCodeFile } from '../../../protocols/verifier-host/code-reads.js'
import { MAX_SOURCE_MESSAGE } from '../../../protocols/verifier-host/protocol.js'
import type { SiteSource } from '../../../protocols/verifier-host/serve/sites.js'
import { isHostReplyValue } from '../host-messages.js'

const PARTITION = 'code:app.example'
const LONG = 'é'.repeat(300)

describe('a code read\'s failure, however long its words', () => {
  it.each([
    ['a missing path that echoes the path the page chose', new ResolutionError('not-found', `${encodeURIComponent(LONG)} is not in this site`)],
    ['a failed proof with a long message', new ResolutionError('unverifiable', 'x'.repeat(5000))],
    ['a plain fault', new Error('y'.repeat(5000))]
  ])('answers %s with a reply main accepts', (_name, error) => {
    const reply = codeFailure(error)
    expect(isHostReplyValue('ipfs-get', reply)).toBe(true)
    expect(reply.ok ? 0 : reply.reason.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
  })

  it('answers an offer of public gateways with a reply main accepts', () => {
    expect(isHostReplyValue('ipfs-get', codeFailure(new GatewaysOffered('z'.repeat(5000))))).toBe(true)
  })

  it('clips the reason of a read whose site cannot be mounted', async () => {
    const sites: SiteSource = { get: async () => { throw new ResolutionError('not-found', `${encodeURIComponent(LONG)} is not in this site`) } }
    const reply = await readCodeFile(sites, 'bafy.ipfs.orivon', PARTITION, undefined, LONG, 1024)
    expect(reply).toMatchObject({ ok: false, failure: 'not-found' })
    expect(isHostReplyValue('ipfs-get', reply)).toBe(true)
  })
})

describe('the file an ipfs-get reply carries', () => {
  const bytes = new Uint8Array([1, 2, 3])

  it('accepts the path it was served at and the type the source gave', () => {
    expect(isHostReplyValue('ipfs-get', { ok: true, bytes })).toBe(true)
    expect(isHostReplyValue('ipfs-get', { ok: true, bytes, servedPath: '/index.html', contentType: 'text/html; charset=utf-8' })).toBe(true)
  })

  it('refuses a path that is not one and a type a page could not be told', () => {
    for (const servedPath of ['index.html', '', 7, `/${'a'.repeat(1100)}`]) expect(isHostReplyValue('ipfs-get', { ok: true, bytes, servedPath }), String(servedPath)).toBe(false)
    for (const contentType of ['', 'text/html\r\nx: y', 'é/é', 'a'.repeat(200), 3]) expect(isHostReplyValue('ipfs-get', { ok: true, bytes, contentType }), String(contentType)).toBe(false)
  })

  it('leaves a path or a type past the bounds out of a read, and keeps the file', async () => {
    const served = (servedPath: string, contentType: string): SiteSource => ({
      get: async () => ({ site: { open: async () => ({ servedPath, contentType, size: bytes.length, body: (async function * () { yield bytes })() }) } }) as never
    })
    const clean = await readCodeFile(served('/index.html', 'text/html'), 'bafy.ipfs.orivon', PARTITION, undefined, undefined, 1024)
    expect(clean).toMatchObject({ ok: true, servedPath: '/index.html', contentType: 'text/html' })
    const odd = await readCodeFile(served(`/${'a'.repeat(1100)}`, 'x\ny'), 'bafy.ipfs.orivon', PARTITION, undefined, undefined, 1024)
    expect(odd).toMatchObject({ ok: true, bytes })
    expect(odd).not.toHaveProperty('servedPath')
    expect(odd).not.toHaveProperty('contentType')
    expect(isHostReplyValue('ipfs-get', odd)).toBe(true)
  })
})
