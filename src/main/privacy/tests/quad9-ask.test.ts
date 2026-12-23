import { describe, expect, it } from 'vitest'
import { QUAD9_QUESTION, askQuad9 } from '../quad9-ask.js'

const answer = (status = 200, type = 'application/dns-message'): Response => new Response(new Uint8Array([0, 0]), { status, headers: { 'content-type': type } })

describe('askQuad9', () => {
  it('asks Quad9 for example.com, with nothing of the person\'s', async () => {
    const sent: Array<[string, RequestInit]> = []
    expect(await askQuad9(async (url, init) => { sent.push([url, init]); return answer() }, 1000)).toBe(true)
    expect(sent[0]?.[0]).toBe(QUAD9_QUESTION)
    expect(sent[0]?.[1]).toMatchObject({ credentials: 'omit', cache: 'no-store', redirect: 'error' })
    expect(new URL(QUAD9_QUESTION).hostname).toBe('dns.quad9.net')
    expect(Buffer.from(new URL(QUAD9_QUESTION).searchParams.get('dns') ?? '', 'base64url').toString('latin1')).toContain('\x07example\x03com\x00')
  })

  it('is false for an error, another kind of answer, and no answer at all', async () => {
    expect(await askQuad9(async () => answer(503), 1000)).toBe(false)
    expect(await askQuad9(async () => answer(200, 'text/html'), 1000)).toBe(false)
    expect(await askQuad9(async () => { throw new Error('net::ERR_CONNECTION_TIMED_OUT') }, 1000)).toBe(false)
  })
})
