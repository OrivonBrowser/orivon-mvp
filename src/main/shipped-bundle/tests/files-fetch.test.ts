import { describe, expect, it } from 'vitest'
import { fetchManifestAtRoot } from '../../../loader/fetch/manifest-at-root.js'
import { ORIGIN, manifestJson, utf8 } from '../../../loader/tests/test-helpers.js'
import { FILES_RESOLVER, filesFetch } from '../files-fetch.js'

const signal = new AbortController().signal
const files = new Map<string, Uint8Array>([
  ['/.well-known/orivon.json', utf8(manifestJson())],
  ['/index.html', utf8('<!doctype html>')],
  ['/my file.png', utf8('png')]
])

describe('a site served from files in hand', () => {
  it('answers the files it holds with their bytes and length', async () => {
    const response = await filesFetch(ORIGIN, files)(`${ORIGIN}/index.html`, [], signal)
    expect(response.status).toBe(200)
    expect(response.ok).toBe(true)
    expect(response.headers?.get('Content-Length')).toBe('15')
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe('<!doctype html>')
  })

  it('finds nothing at any other path of the origin', async () => {
    const response = await filesFetch(ORIGIN, files)(`${ORIGIN}/missing.html`, [], signal)
    expect([response.ok, response.status]).toEqual([false, 404])
    expect(response.headers?.get('content-length')).toBe('0')
  })

  it('answers a path held under its decoded name as well', async () => {
    expect((await filesFetch(ORIGIN, files)(`${ORIGIN}/my%20file.png`, [], signal)).status).toBe(200)
  })

  it('answers for no other origin', async () => {
    await expect(filesFetch(ORIGIN, files)('https://other.example/index.html', [], signal)).rejects.toThrow(/cannot answer for/)
  })

  it('serves the manifest to the loader\'s own read of it, with no name looked up', async () => {
    const read = await fetchManifestAtRoot(filesFetch(ORIGIN, files), FILES_RESOLVER, ORIGIN, undefined)
    expect(read.kind).toBe('app')
  })

  it('resolves no name, and says it holds the files itself', async () => {
    await expect(FILES_RESOLVER('anything.example')).rejects.toThrow(/resolve no name/)
    expect(FILES_RESOLVER.atFarEnd?.(ORIGIN)).toBe(true)
  })
})
