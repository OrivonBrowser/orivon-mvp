import { describe, expect, it } from 'vitest'
import { MAX_ASSET_BYTES, bundleTree } from '../../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { ORIGIN, manifestJson, utf8 } from '../../../loader/tests/test-helpers.js'
import { listedFiles } from '../listed-files.js'

const filesOf = (manifest: string, others: Record<string, string> = { '/index.html': '<!doctype html>' }): Map<string, Uint8Array> =>
  new Map([[MANIFEST_PATH, utf8(manifest)], ...Object.entries(others).map(([path, text]) => [path, utf8(text)] as const)])

describe('the files a bundle hash covers', () => {
  it('are the manifest, the entry and the assets it lists, hashed as the loader hashes a fetched bundle', async () => {
    const files = filesOf(manifestJson({ assets: ['app.js', 'img/a b.png'] }), { '/index.html': 'page', '/app.js': 'code', '/img/a%20b.png': 'png' })
    const read = await listedFiles(ORIGIN, files)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect([...read.listed.keys()].sort()).toEqual(['/.well-known/orivon.json', '/app.js', '/img/a%20b.png', '/index.html'])
    expect(read.bundleHash).toBe((await bundleTree([...files].map(([path, content]) => ({ path, content })))).root)
    expect(read.manifest.entry).toBe('index.html')
  })

  it('leave out a file the manifest does not list, so adding one changes nothing', async () => {
    const files = filesOf(manifestJson())
    const before = await listedFiles(ORIGIN, files)
    files.set('/notes.txt', utf8('not listed'))
    const after = await listedFiles(ORIGIN, files)
    expect(after.ok && before.ok && after.bundleHash === before.bundleHash).toBe(true)
    expect(after.ok && [...after.listed.keys()].includes('/notes.txt')).toBe(false)
  })

  it('change when a listed file does', async () => {
    const before = await listedFiles(ORIGIN, filesOf(manifestJson()))
    const after = await listedFiles(ORIGIN, filesOf(manifestJson(), { '/index.html': 'changed' }))
    expect(before.ok && after.ok && before.bundleHash !== after.bundleHash).toBe(true)
  })

  it('are refused, in words, when there is no manifest', async () => {
    expect(await listedFiles(ORIGIN, new Map([['/index.html', utf8('page')]]))).toEqual({ ok: false, reason: 'the files hold no /.well-known/orivon.json' })
  })

  it('are refused when the manifest is not UTF-8 text or does not read', async () => {
    expect(await listedFiles(ORIGIN, new Map([[MANIFEST_PATH, new Uint8Array([0xff, 0xfe, 0x00])]]))).toEqual({ ok: false, reason: 'the manifest is not UTF-8 text' })
    const unread = await listedFiles(ORIGIN, filesOf('{"orivonApiVersion":0}'))
    expect(unread.ok).toBe(false)
    expect(!unread.ok && unread.reason).toMatch(/^the manifest does not read: /)
  })

  it('are refused when the manifest lists a file the files do not hold, naming it', async () => {
    const read = await listedFiles(ORIGIN, filesOf(manifestJson({ assets: ['missing.js'] })))
    expect(read).toEqual({ ok: false, reason: 'the manifest lists missing.js, which the files do not hold' })
  })

  it('are refused when the manifest lists a path that leaves the site', async () => {
    const read = await listedFiles(ORIGIN, filesOf(manifestJson({ entry: 'https://other.example/index.html' })))
    expect(read.ok).toBe(false)
  })

  it('are refused, in words, when a listed file is past the size an asset may be, which the manifest cannot tell', async () => {
    const files = filesOf(manifestJson({ assets: ['big.bin'] }))
    files.set('/big.bin', new Uint8Array(MAX_ASSET_BYTES + 1))
    const read = await listedFiles(ORIGIN, files)
    expect(read.ok).toBe(false)
    expect(!read.ok && read.reason).toMatch(/^the files cannot be hashed as a bundle: asset exceeds MAX_ASSET_BYTES/)
  })
})
