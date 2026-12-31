import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PackageFetch } from '../package-download.js'
import { createReleaseReader } from '../release-reader.js'
import type { ReleaseReaderDeps } from '../release-reader.js'
import { listBytes, packageOf, testKey } from './signed-list.test-helpers.js'

const key = testKey()
const BODY = Buffer.from('the package')
const file = packageOf('orivon_1.2.0_amd64.deb', BODY)
const NAME = 'https://latest.example'
const LIST = 'https://api.example/releases'
const DOWNLOAD = 'https://dl.example/download'

type Routes = Record<string, () => Response>

const ok = (body: string | Buffer): (() => Response) => () => new Response(body as BodyInit, { status: 200 })
const status = (code: number, headers: Record<string, string> = {}): (() => Response) => () => new Response('x', { status: code, headers })

function signedAt (base: string, version = '1.2.0', signer = key): Routes {
  const bytes = listBytes(version, [file])
  return { [`${base}/orivon-update.json`]: ok(bytes), [`${base}/orivon-update.json.sig`]: ok(`${signer.sign(bytes)}\n`), [`${base}/${file.name}`]: ok(BODY) }
}

const release = (tag: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  tag_name: tag, draft: false, prerelease: false, published_at: '2026-11-05T00:00:00Z', assets: [{ name: 'orivon-update.json' }, { name: 'orivon-update.json.sig' }], ...over
})

function reader (routes: Routes, over: Partial<ReleaseReaderDeps> = {}): { read: ReturnType<typeof createReleaseReader>, asked: string[], logs: string[] } {
  const asked: string[] = []
  const logs: string[] = []
  const fetch: PackageFetch = async (url) => {
    asked.push(url)
    const route = routes[url]
    if (route === undefined) throw new Error(`net::ERR_NAME_NOT_RESOLVED ${url}`)
    return route()
  }
  const read = createReleaseReader({ name: { fetch, base: NAME }, github: { fetch, list: LIST, download: DOWNLOAD }, keys: [key.publicPem], log: (message) => { logs.push(message) }, ...over })
  return { read, asked, logs }
}

describe('reading from the name', () => {
  it('answers the signed release, keeping the exact bytes and signature', async () => {
    const answer = await reader(signedAt(NAME)).read.read('name')
    expect(answer.kind).toBe('release')
    if (answer.kind !== 'release') return
    expect(answer.release).toMatchObject({ version: '1.2.0', files: [file], source: 'name' })
    expect(Buffer.from(answer.release.list)).toEqual(listBytes('1.2.0', [file]))
    expect(answer.publishedAt).toBeUndefined()
  })

  it('answers none for a folder that was proved and lacks the list', async () => {
    const missing = status(404, { 'x-orivon-content-root': 'bafy' })
    expect(await reader({ [`${NAME}/orivon-update.json`]: missing, [`${NAME}/orivon-update.json.sig`]: missing }).read.read('name')).toEqual({ kind: 'none' })
  })

  it.each([404, 502, 503, 301])('fails on a %i that proves nothing', async (code) => {
    const { read, logs } = reader({ [`${NAME}/orivon-update.json`]: status(code), [`${NAME}/orivon-update.json.sig`]: status(code) })
    expect(await read.read('name')).toMatchObject({ kind: 'failed' })
    expect(logs).toHaveLength(1)
  })

  it('fails on a list another key signed, and on no network, without rejecting', async () => {
    expect(await reader(signedAt(NAME, '1.2.0', testKey())).read.read('name')).toMatchObject({ kind: 'failed', why: expect.stringContaining('trusted key') })
    expect(await reader({}).read.read('name')).toMatchObject({ kind: 'failed', why: expect.stringContaining('ERR_NAME_NOT_RESOLVED') })
  })

  it('fails on a list past the cap', async () => {
    const routes = { [`${NAME}/orivon-update.json`]: ok('x'.repeat(70_000)), [`${NAME}/orivon-update.json.sig`]: ok('AA==') }
    expect(await reader(routes).read.read('name')).toMatchObject({ kind: 'failed', why: expect.stringContaining('larger than allowed') })
  })
})

describe('reading from GitHub', () => {
  const listed = (...releases: unknown[]): Routes => ({ [LIST]: ok(JSON.stringify(releases)) })

  it('takes the newest full release by version, with its date', async () => {
    const { read } = reader({
      ...listed(release('v1.1.0'), release('v1.2.0'), release('v1.3.0', { prerelease: true }), release('v1.4.0', { draft: true }), release('nightly'), release('v1.5.0-rc.1')),
      ...signedAt(`${DOWNLOAD}/v1.2.0`)
    })
    expect(await read.read('github')).toMatchObject({ kind: 'release', publishedAt: Date.parse('2026-11-05T00:00:00Z'), release: { version: '1.2.0', source: 'github' } })
  })

  it('names an unsigned newer release instead of offering an older signed one', async () => {
    const { read, asked } = reader({ ...listed(release('v1.2.0'), release('v1.3.0', { assets: [{ name: 'orivon-update.json' }] })), ...signedAt(`${DOWNLOAD}/v1.2.0`) })
    expect(await read.read('github')).toEqual({ kind: 'none', unsigned: { version: '1.3.0', publishedAt: Date.parse('2026-11-05T00:00:00Z') } })
    expect(asked).toEqual([LIST])
  })

  it('refuses a list of another version attached to the tag', async () => {
    const { read } = reader({ ...listed(release('v1.3.0')), ...signedAt(`${DOWNLOAD}/v1.3.0`, '1.2.0') })
    expect(await read.read('github')).toMatchObject({ kind: 'failed', why: expect.stringContaining('1.2.0') })
  })

  it('takes no address from the list', async () => {
    const { read, asked } = reader({ ...listed(release('v1.2.0', { html_url: 'https://evil.example', assets: [{ name: 'orivon-update.json', browser_download_url: 'https://evil.example/a' }, { name: 'orivon-update.json.sig' }] })), ...signedAt(`${DOWNLOAD}/v1.2.0`) })
    await read.read('github')
    expect(asked.every((url) => url.startsWith(LIST) || url.startsWith(DOWNLOAD))).toBe(true)
  })

  it('tells nothing to report from a source that answered, and a failure from one that did not', async () => {
    expect(await reader({ [LIST]: status(404) }).read.read('github')).toEqual({ kind: 'none' })
    expect(await reader(listed()).read.read('github')).toEqual({ kind: 'none' })
    expect(await reader({ [LIST]: status(403) }).read.read('github')).toEqual({ kind: 'failed', why: 'GitHub answered 403' })
    expect(await reader({ [LIST]: ok('<html>') }).read.read('github')).toMatchObject({ kind: 'failed' })
    expect(await reader({ ...listed(release('v1.2.0')), [`${DOWNLOAD}/v1.2.0/orivon-update.json`]: status(404), [`${DOWNLOAD}/v1.2.0/orivon-update.json.sig`]: status(404) }).read.read('github')).toMatchObject({ kind: 'failed' })
  })
})

describe('downloading', () => {
  const inFolder = async (run: (dir: string) => Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-reader-'))
    try { await run(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
  }

  it.each(['name', 'github'] as const)('asks the source the release came from: %s', async (source) => {
    await inFolder(async (dir) => {
      const { read, asked } = reader({ [LIST]: ok(JSON.stringify([release('v1.2.0')])), ...signedAt(source === 'name' ? NAME : `${DOWNLOAD}/v1.2.0`) })
      const answer = await read.read(source)
      if (answer.kind !== 'release') throw new Error(answer.kind)
      const path = await read.download(answer.release, file, dir, () => {}, new AbortController().signal)
      expect(readFileSync(path)).toEqual(BODY)
      expect(asked.at(-1)).toBe(source === 'name' ? `${NAME}/${file.name}` : `${DOWNLOAD}/v1.2.0/${file.name}`)
    })
  })

  it('downloads only a file the signed list names', async () => {
    await inFolder(async (dir) => {
      const { read } = reader(signedAt(NAME))
      const answer = await read.read('name')
      if (answer.kind !== 'release') throw new Error(answer.kind)
      await expect(read.download(answer.release, { ...file, sha256: '0'.repeat(64) }, dir, () => {}, new AbortController().signal)).rejects.toThrow(/signed list/)
    })
  })
})
