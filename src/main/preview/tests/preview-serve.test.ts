import { describe, expect, it, vi } from 'vitest'
import { PREVIEW_CSP, pathOfRequest, servePreview, type FileAnswer, type ServedContent } from '../preview-serve.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const signal = new AbortController().signal
const text = (body: Uint8Array | string): string => typeof body === 'string' ? body : new TextDecoder().decode(body)

function contentOf (answer: FileAnswer, kept = true): ServedContent & { read: ReturnType<typeof vi.fn>, kept: ReturnType<typeof vi.fn> } {
  return { cid: CID, read: vi.fn(async () => answer), kept: vi.fn(async () => kept) } as never
}

const file = (body: string, extra: Partial<Extract<FileAnswer, { ok: true }>> = {}): FileAnswer => ({ ok: true, bytes: new TextEncoder().encode(body), ...extra })

describe('the paths a preview answers', () => {
  it('reads the root as no path, and each segment as the host reads a path', () => {
    expect(pathOfRequest('/')).toEqual({ path: undefined })
    expect(pathOfRequest('/index.html')).toEqual({ path: 'index.html' })
    expect(pathOfRequest('/img/a%20b.png')).toEqual({ path: 'img/a b.png' })
    expect(pathOfRequest('/docs/')).toEqual({ path: 'docs' })
  })

  it('has no path for a segment that is empty, a dot, or hides a slash, a control character, or a query', () => {
    for (const pathname of ['//x', '/a//b', '/./x', '/../x', '/a/%2e%2e/b', '/a%2Fb', '/a%5Cb', '/a%00b', '/a%0Ab', '/a%3Fb', '/a%23b', '/%E0%A4%A', '/a/%']) {
      expect(pathOfRequest(pathname), pathname).toBeUndefined()
    }
  })
})

describe('what a preview answers', () => {
  it('serves a file of its own content under the policy that lets nothing out, with the type the host named', async () => {
    const content = contentOf(file('<p>hi</p>', { servedPath: '/index.html' }))
    const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/`, method: 'GET' }, content, signal)
    expect(reply.status).toBe(200)
    expect(reply.outcome).toBe('served')
    expect(text(reply.body)).toBe('<p>hi</p>')
    expect(reply.headers['content-type']).toContain('text/html')
    expect(reply.headers['content-security-policy']).toBe(PREVIEW_CSP)
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['referrer-policy']).toBe('no-referrer')
    expect(content.read).toHaveBeenCalledWith(undefined, signal)
  })

  it('asks for the file the address names, decoded', async () => {
    const content = contentOf(file('body{}'))
    const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/css/site%20one.css?v=2#top`, method: 'GET' }, content, signal)
    expect(content.read).toHaveBeenCalledWith('css/site one.css', signal)
    expect(reply.headers['content-type']).toContain('text/css')
  })

  it('answers a HEAD with the headers and no body', async () => {
    const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/a.js`, method: 'HEAD' }, contentOf(file('x=1')), signal)
    expect(reply.status).toBe(200)
    expect(reply.body).toBe('')
  })

  it('never lets a script ask for anything: connect-src is none and no source names another host', () => {
    expect(PREVIEW_CSP).toContain("connect-src 'none'")
    expect(PREVIEW_CSP).toContain("form-action 'none'")
    expect(PREVIEW_CSP).toContain("object-src 'none'")
    expect(PREVIEW_CSP).toContain("frame-ancestors 'self'")
    expect(PREVIEW_CSP).not.toMatch(/https?:|wss?:|\*/)
  })

  it('refuses any method but GET and HEAD, and reads nothing for it', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'CONNECT']) {
      const content = contentOf(file('x'))
      const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/`, method }, content, signal)
      expect(reply.status, method).toBe(405)
      expect(reply.outcome).toBe('refused')
      expect(reply.headers['allow']).toBe('GET, HEAD')
      expect(content.read).not.toHaveBeenCalled()
    }
  })

  it('refuses another host, scheme or credential, and an address that is no address, reading nothing', async () => {
    const outside = [`https://example.com/`, `http://${CID}.ipfs.orivon/`, `https://user:pw@${CID}.ipfs.orivon/`, `https://${CID}.ipfs.orivon:8443/`, `https://other.ipfs.orivon/`]
    for (const url of outside) {
      const content = contentOf(file('x'))
      const reply = await servePreview({ url, method: 'GET' }, content, signal)
      expect(reply.status, url).toBe(403)
      expect(reply.outcome).toBe('refused')
      expect(content.read).not.toHaveBeenCalled()
      expect(content.kept).not.toHaveBeenCalled()
    }
    const bad = await servePreview({ url: 'not a url', method: 'GET' }, contentOf(file('x')), signal)
    expect(bad.status).toBe(400)
  })

  it('says there is no such file for a path no file can have, before it asks anything', async () => {
    const content = contentOf(file('x'))
    const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/a%2Fb`, method: 'GET' }, content, signal)
    expect(reply.status).toBe(404)
    expect(content.read).not.toHaveBeenCalled()
  })

  it('answers nothing once the site no longer keeps the content, and does not read the file', async () => {
    const content = contentOf(file('secret'), false)
    const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/`, method: 'GET' }, content, signal)
    expect(reply.status).toBe(410)
    expect(reply.outcome).toBe('missing')
    expect(text(reply.body)).not.toContain('secret')
    expect(content.read).not.toHaveBeenCalled()
  })

  it('shows a page that says what could not be read, each failure with its own words, never the reason the host gave', async () => {
    const cases: Array<[Extract<FileAnswer, { ok: false }>['failure'], number]> = [['not-found', 404], ['limit', 413], ['unverifiable', 502], ['refused', 404], ['unavailable', 404]]
    for (const [failure, status] of cases) {
      const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/x.txt`, method: 'GET' }, contentOf({ ok: false, failure }), signal)
      expect(reply.status, failure).toBe(status)
      expect(reply.outcome).toBe('missing')
      expect(reply.headers['content-type']).toContain('text/html')
      expect(reply.headers['content-security-policy']).toBe(PREVIEW_CSP)
    }
  })

  it('answers a read that throws with a page, not an error', async () => {
    const content = { cid: CID, kept: async () => true, read: async () => { throw new Error('the host went away') } } as ServedContent
    const reply = await servePreview({ url: `https://${CID}.ipfs.orivon/`, method: 'GET' }, content, signal)
    expect(reply.status).toBe(500)
    expect(text(reply.body)).not.toContain('went away')
  })
})
