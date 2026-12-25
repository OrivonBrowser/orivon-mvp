// What a routed fetch owes the app about an answer: its integrity, what a clone keeps, the bodies a browser reads
// though the decompressor alone would not, and the address a relative request is made against.
import { createHash } from 'node:crypto'
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { bytes, concat, fakeSocket, fakeTarget, installRouted } from './routed.test-helpers.js'
import type { FetchRouteTarget } from '../types.js'

function answering (...chunks: Uint8Array[]): FetchRouteTarget {
  const target = fakeTarget({ connectSecure: async () => fakeSocket(chunks) })
  installRouted(target)
  return target
}

const reply = (body: Uint8Array | string, headers = ''): Uint8Array => {
  const content = typeof body === 'string' ? bytes(body) : body
  return concat(bytes(`HTTP/1.1 200 OK\r\nContent-Length: ${content.byteLength}\r\n${headers}\r\n`), content)
}

const hashOf = (text: string, algorithm = 'sha256'): string => `${algorithm}-${createHash(algorithm).update(text).digest('base64')}`
const URL_A = 'https://api.example/file#part'

describe('routed fetch -- integrity', () => {
  it.each([
    hashOf('hello'),
    hashOf('hello', 'sha512'),
    `${hashOf('other')} ${hashOf('hello')}`,
    `${hashOf('other')} ${hashOf('hello', 'sha384')}`,
    'md5-abc'
  ])('hands over the response for %s', async (integrity) => {
    const response = await answering(reply('hello', 'X-A: b\r\n')).fetch!(URL_A, { integrity })
    expect(response.url).toBe('https://api.example/file')
    expect(response.headers.get('x-a')).toBe('b')
    await expect(response.text()).resolves.toBe('hello')
  })

  it.each([
    hashOf('other'),
    `${hashOf('hello')} ${hashOf('other', 'sha512')}`
  ])('is a network error for %s', async (integrity) => {
    await expect(answering(reply('hello')).fetch!(URL_A, { integrity })).rejects.toMatchObject({ name: 'TypeError', message: 'Failed to fetch' })
  })

  it('reads the integrity a Request carries', async () => {
    const request = { url: URL_A, integrity: hashOf('other') }
    await expect(answering(reply('hello')).fetch!(request as unknown as string)).rejects.toMatchObject({ name: 'TypeError' })
  })

  it('checks the decoded content', async () => {
    const target = answering(reply(gzipSync('hello'), 'Content-Encoding: gzip\r\n'))
    await expect((await target.fetch!(URL_A, { integrity: hashOf('hello') })).text()).resolves.toBe('hello')
  })
})

describe('routed fetch -- a cloned response', () => {
  it('keeps the address and the redirected flag, on the clone of a clone too', async () => {
    const response = await answering(reply('hello')).fetch!(URL_A)
    const copy = response.clone().clone()
    expect(copy.url).toBe('https://api.example/file')
    expect(copy.redirected).toBe(false)
    await expect(copy.text()).resolves.toBe('hello')
  })

  it('keeps the type and address of an opaque redirect', async () => {
    const target = answering(bytes('HTTP/1.1 302 Found\r\nLocation: /next\r\nContent-Length: 0\r\n\r\n'))
    const response = await target.fetch!(URL_A, { redirect: 'manual' })
    expect(response.clone()).toMatchObject({ type: 'opaqueredirect', url: 'https://api.example/file' })
  })
})

describe('routed fetch -- compressed bodies a browser reads', () => {
  const text = 'hello '.repeat(50)

  it.each([
    ['gzip', gzipSync(text)],
    ['deflate', deflateSync(text)],
    ['deflate', deflateRawSync(text)]
  ])('decodes %s', async (coding, body) => {
    await expect((await answering(reply(body, `Content-Encoding: ${coding}\r\n`)).fetch!(URL_A)).text()).resolves.toBe(text)
  })

  it('decodes a body whose first two bytes arrive apart', async () => {
    const body = deflateSync(text)
    const target = answering(bytes(`HTTP/1.1 200 OK\r\nContent-Encoding: deflate\r\nContent-Length: ${body.byteLength}\r\n\r\n`), body.subarray(0, 1), body.subarray(1))
    await expect((await target.fetch!(URL_A)).text()).resolves.toBe(text)
  })

  it.each(['gzip', 'deflate'])('reads an empty chunked %s answer as empty', async (coding) => {
    const target = answering(bytes(`HTTP/1.1 200 OK\r\nContent-Encoding: ${coding}\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`))
    await expect((await target.fetch!(URL_A)).text()).resolves.toBe('')
  })

  it('still fails a body that is not what it says', async () => {
    const response = await answering(reply('not gzip at all', 'Content-Encoding: gzip\r\n')).fetch!(URL_A)
    await expect(response.text()).rejects.toThrow()
  })
})

describe('routed fetch -- a relative address', () => {
  it('resolves against the document\'s base address, as XMLHttpRequest does', async () => {
    const hosts: string[] = []
    const target = fakeTarget({
      location: { origin: 'https://app.example', href: 'https://app.example/index.html' },
      connectSecure: async ({ host }) => { hosts.push(host); return fakeSocket([reply('hello')]) }
    })
    target.document = { baseURI: 'https://api.example/v1/' }
    installRouted(target)
    const response = await target.fetch!('things')
    expect(response.url).toBe('https://api.example/v1/things')
    expect(hosts).toEqual(['api.example'])
  })
})
