import { describe, expect, it, vi } from 'vitest'
import { bundlePackSource, loopbackPackSource } from '../pack-sources.js'

describe('the pack of an installed app', () => {
  it('is read from the bundle at the canonical path of the folder and the file', async () => {
    const readAsset = vi.fn(async (_origin: string, path: string) => path === '/workers/a%20b.js' ? new Uint8Array([1, 2, 3]) : undefined)
    const source = bundlePackSource({ readAsset }, 'https://k.ipns.orivon', 'workers/')
    expect(await source.read('a b.js', 10)).toEqual({ ok: true, bytes: new Uint8Array([1, 2, 3]) })
    expect(readAsset).toHaveBeenCalledWith('https://k.ipns.orivon', '/workers/a%20b.js')
  })

  it('says so when the bundle does not hold the file, when it is longer than expected, and when the path cannot be a bundle path', async () => {
    const source = bundlePackSource({ readAsset: async () => new Uint8Array(5) }, 'https://k.ipns.orivon', 'workers/')
    expect(await source.read('x.js', 4)).toEqual({ ok: false, reason: expect.stringContaining('longer') })
    expect(await source.read('../x.js', 10)).toEqual({ ok: false, reason: expect.stringContaining('not one the bundle') })
    const empty = bundlePackSource({ readAsset: async () => undefined }, 'https://k.ipns.orivon', 'workers/')
    expect(await empty.read('x.js', 10)).toEqual({ ok: false, reason: expect.stringContaining('do not hold') })
  })
})

describe('the pack of a page on this computer', () => {
  it.each(['http://127.0.0.1:5173', 'http://localhost:3000', 'http://[::1]:8080'])('is read from the dev server at %s', async (origin) => {
    const fetchCapped = vi.fn(async () => new Uint8Array([7]))
    const source = loopbackPackSource(fetchCapped, origin, 'pack/')
    expect(await source.read('pack.json', 100)).toEqual({ ok: true, bytes: new Uint8Array([7]) })
    expect(fetchCapped).toHaveBeenCalledWith(`${origin}/pack/pack.json`, 100)
  })

  it.each(['https://example.com', 'http://192.168.0.5:3000', 'https://k.ipns.orivon', 'not an origin'])('never reads from %s', async (origin) => {
    const fetchCapped = vi.fn(async () => new Uint8Array([7]))
    expect(await loopbackPackSource(fetchCapped, origin, 'pack/').read('pack.json', 100)).toEqual({ ok: false, reason: expect.stringContaining('not a loopback') })
    expect(fetchCapped).not.toHaveBeenCalled()
  })

  it('says so when the dev server does not answer with the file', async () => {
    const source = loopbackPackSource(async () => null, 'http://127.0.0.1:1', 'pack/')
    expect(await source.read('a.js', 10)).toEqual({ ok: false, reason: expect.stringContaining('dev server') })
  })
})
