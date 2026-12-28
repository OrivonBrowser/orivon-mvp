import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('the way a build leaves a payload in the browser\'s code', () => {
  beforeEach(() => { vi.resetModules() })
  afterEach(() => { vi.unstubAllGlobals() })

  it('hands back the pre-installed packets as the build left them, and none when it left none or what is no list', async () => {
    const { embeddedPackets } = await import('../../preinstalled/embedded.js')
    expect(embeddedPackets()).toEqual([])
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', 'not json')
    expect(embeddedPackets()).toEqual([])
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', '{"store":"site-a"}')
    expect(embeddedPackets()).toEqual([])
    const feed = { type: 'search', id: 'feed', name: 'A feed', url: 'https://feed.example/?q=%s' }
    const list = [{ store: 'site-a', bundleHash: `sha256:${'a'.repeat(64)}`, namespaces: ['.eth'], look: { names: ['Site A', 'A feed'], marks: ['sha256:ff'], words: ['acme'] }, declarations: [feed], info: { summary: 'Site A.', gui: 'a.html' } }, { store: 'b', bundleHash: `sha256:${'b'.repeat(64)}`, namespaces: [], look: { names: [], marks: [], words: [] }, declarations: [] }]
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify(list))
    expect(embeddedPackets()).toEqual(list)
    // An entry that lists no namespaces, or something that is no list, declares none; a name that is no text is left out.
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify([{ store: 'c', bundleHash: 'x' }, { store: 'd', bundleHash: 'y', namespaces: '.eth' }, { store: 'e', bundleHash: 'z', namespaces: ['.eth', 7] }]))
    expect(embeddedPackets().map((each) => each.namespaces)).toEqual([[], [], ['.eth']])
    // The same for the look: an entry that holds none, or lists that are no lists, holds nothing; a name or a digest that is no text is left out.
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify([{ store: 'c', bundleHash: 'x' }, { store: 'd', bundleHash: 'y', look: 'Acme' }, { store: 'e', bundleHash: 'z', look: { names: ['Acme', 7], marks: 'sha256:aa', words: ['acme', null] } }]))
    expect(embeddedPackets().map((each) => each.look)).toEqual([{ names: [], marks: [], words: [] }, { names: [], marks: [], words: [] }, { names: ['Acme'], marks: [], words: ['acme'] }])
    // The same for the declarations and the `package` block: an entry that holds none, or what is no list or no block, declares nothing and has no block; an item with no type or id, and a member that is no text, are left out.
    vi.stubGlobal('__ORIVON_PREINSTALLED_SITES__', JSON.stringify([{ store: 'c', bundleHash: 'x' }, { store: 'd', bundleHash: 'y', declarations: 'feed', info: 'Acme' }, { store: 'e', bundleHash: 'z', declarations: [feed, 7, { id: 'no-type' }, { type: 'search' }], info: { summary: 'Acme.', gui: 7, picture: ['x'] } }, { store: 'f', bundleHash: 'w', info: [1] }]))
    expect(embeddedPackets().map((each) => [each.declarations, each.info])).toEqual([[[], undefined], [[], undefined], [[feed], { summary: 'Acme.' }], [[], undefined]])
  })

  it('reads a payload the build left in a file when it is first asked for, and refuses a file that is missing or changed, noting it once', async () => {
    const { embeddedPayload } = await import('../embedded.js')
    const { EMBEDDED_DIR, storedPayload } = await import('../stored-payload.js')
    const made = { files: ['HOST'] }
    const json = JSON.stringify(made)
    const dir = await mkdtemp(join(tmpdir(), 'orivon-embedded-'))
    const path = `${EMBEDDED_DIR}/sample.json`
    const read = embeddedPayload(() => storedPayload(path, json), (value) => value as typeof made, () => { throw new Error('no files') }, dir)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(() => read()).toThrow(new Error('no files'))
      expect(warned).toHaveBeenCalledTimes(1)
      await mkdir(join(dir, EMBEDDED_DIR))
      await writeFile(join(dir, path), json)
      expect(read()).toEqual(made)
      await writeFile(join(dir, path), json.replace('HOST', 'HOSt'))
      expect(() => read()).toThrow(new Error('no files'))
      expect(warned).toHaveBeenCalledTimes(1)
    } finally {
      warned.mockRestore()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
