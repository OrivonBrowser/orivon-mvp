import { describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_FAILED, OFFER_FAILED_STATUS, OFFER_FILE, OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import type { Imported, Offered } from '../../../../integrations/host-offer-wire.js'
import { COPY_WAITS_MS } from '../../../../integrations/offer-wait.js'
import type { CarryFailure } from '../../../../integrations/offer-wait.js'
import { KEPT_NAMES_CARRY_PATH } from '../../kept-names-file.js'
import { EARLIER_SETTING_KEYS, NODE_SETTINGS_CARRY } from '../../node-settings-file.js'
import { KEYED_CARRY_PATH } from '../../keyed-principals-file.js'
import { PUBLISHING_CARRY_PATH } from '../../publishing-file.js'
import { IMPORTING_MARK, KEY_SECRET_NAME, importOffered } from '../import-offered.js'
import type { ImportDeps } from '../import-offered.js'
import { createPageFs } from '../storage/page-fs.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

interface Lent {
  readonly offered: Offered | 404 | 'garbage' | 'not-ready' | 'busy' | `failed:${string}` | 'failed-garbled'
  readonly files: Readonly<Record<string, Uint8Array>>
  readonly words: Imported[]
  /** The status the word is answered with. */
  readonly answers?: number
  /** A file whose bytes are served in two pieces, the second failing. */
  readonly failing?: string
}

/** The browser's end of the offer, as the page's fetch sees it. */
function fetchOf (lent: Lent): ImportDeps['fetch'] {
  return async (input, init) => {
    const respond = (status: number, body: BodyInit | null = null): Response => new Response(body, { status })
    if (input === OFFER_INDEX) {
      if (lent.offered === 404) return respond(404)
      if (lent.offered === 'garbage') return respond(200, '{"files": 3}')
      if (lent.offered === 'not-ready') return respond(503, '{"state":"not-ready"}')
      if (lent.offered === 'busy') return respond(503, 'try later')
      if (typeof lent.offered === 'string' && lent.offered.startsWith('failed:')) return respond(OFFER_FAILED_STATUS, JSON.stringify({ state: OFFER_FAILED, why: lent.offered.slice('failed:'.length) }))
      if (lent.offered === 'failed-garbled') return respond(OFFER_FAILED_STATUS, 'not json')
      return respond(200, JSON.stringify(lent.offered))
    }
    if (input.startsWith(OFFER_FILE)) {
      const path = decodeURIComponent(input.slice(input.indexOf('=') + 1))
      const bytes = lent.files[path]
      if (bytes === undefined) return respond(404)
      if (path === lent.failing) {
        const broken = new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(bytes.slice(0, 2)); controller.error(new Error('the connection ended')) } })
        return respond(200, broken)
      }
      return respond(200, bytes as BodyInit)
    }
    if (input === OFFER_DONE && init?.method === 'POST') {
      lent.words.push(JSON.parse(init.body ?? '{}') as Imported)
      return respond(lent.answers ?? 204)
    }
    return respond(404)
  }
}

function page (): { fs: ReturnType<typeof createPageFs>, backend: ReturnType<typeof memoryBackend>, kept: Map<string, string>, deps: (lent: Lent) => ImportDeps } {
  const backend = memoryBackend()
  const fs = createPageFs(backend)
  const kept = new Map<string, string>()
  return { fs, backend, kept, deps: (lent) => ({ fetch: fetchOf(lent), fs, keep: (name, value) => { kept.set(name, value) }, forget: (name) => { kept.delete(name) } }) }
}

const offered: Offered = { files: [{ path: 'blocks.db', size: 6 }, { path: 'sub/keys.db', size: 3 }], values: { [KEY_SECRET_NAME]: 'c2VhbGVk' } }
const files = { 'blocks.db': text('abcdef'), 'sub/keys.db': text('xyz') }

describe('importing what the browser offers', () => {
  it('copies the files and keeps the sealed secret, then tells the browser what it holds', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    expect(await importOffered(deps({ offered, files, words }))).toBe('imported')
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('abcdef')
    expect(new TextDecoder().decode(backend.files.get('sub/keys.db'))).toBe('xyz')
    expect(kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
    expect(backend.files.has(IMPORTING_MARK)).toBe(false)
    expect(words).toEqual([{ ok: true, files: [{ path: 'blocks.db', size: 6 }, { path: 'sub/keys.db', size: 3 }] }])
  })

  it('does nothing when nothing is offered', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    expect(await importOffered(deps({ offered: 404, files: {}, words }))).toBe('none')
    expect(backend.files.size).toBe(0)
    expect(words).toEqual([])
  })

  it('says it waits, and writes and says nothing, while the browser holds an earlier node it cannot lend yet', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    expect(await importOffered(deps({ offered: 'not-ready', files, words }))).toBe('waiting')
    expect(backend.files.size).toBe(0)
    expect(kept.size).toBe(0)
    expect(words).toEqual([])
  })

  it('leaves the node down, writes nothing and says nothing back, when the door says the browser refused the earlier node, with the door\'s code as the reason', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    const why: CarryFailure[] = []
    expect(await importOffered({ ...deps({ offered: 'failed:key-locked', files, words }), onFailure: (reason) => { why.push(reason) } })).toBe('failed')
    expect(why).toEqual(['refused-key-locked'])
    expect(backend.files.size).toBe(0)
    expect(kept.size).toBe(0)
    expect(words).toEqual([])
  })

  it('makes a door\'s reason that is no code "refused", and reads a "failed" status without the door\'s word as no answer it can use: both leave the node down', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    const why: CarryFailure[] = []
    expect(await importOffered({ ...deps({ offered: 'failed:/home/person/.config', files, words }), onFailure: (reason) => { why.push(reason) } })).toBe('failed')
    expect(await importOffered({ ...deps({ offered: 'failed-garbled', files, words }), onFailure: (reason) => { why.push(reason) } })).toBe('failed')
    expect(why).toEqual(['refused-refused', 'offer-unreadable'])
    expect(backend.files.size).toBe(0)
  })

  it('reads a 503 that is not the door\'s word as a failure, never as a wait', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    const why: CarryFailure[] = []
    expect(await importOffered({ ...deps({ offered: 'busy', files, words }), onFailure: (reason) => { why.push(reason) } })).toBe('failed')
    expect(backend.files.size).toBe(0)
    expect(why).toEqual(['offer-unreadable'])
  })

  it('takes a door that cannot be reached for no "none": it says it failed and writes nothing, since an earlier node may be lent', async () => {
    const { backend, deps } = page()
    const why: CarryFailure[] = []
    const unreachable = async (): Promise<never> => { throw new Error('the door is gone') }
    expect(await importOffered({ ...deps({ offered, files, words: [] }), fetch: unreachable, onFailure: (reason) => { why.push(reason) } })).toBe('failed')
    expect(backend.files.size).toBe(0)
    expect(why).toEqual(['offer-unreadable'])
  })

  it('leaves nothing behind when a file does not arrive whole, and says it did not import', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    const why: CarryFailure[] = []
    expect(await importOffered({ ...deps({ offered, files, words, failing: 'sub/keys.db' }), onFailure: (reason) => { why.push(reason) } })).toBe('failed')
    expect([...backend.files.keys()]).toEqual([])
    expect(kept.size).toBe(0)
    expect(words).toEqual([{ ok: false }])
    expect(why).toEqual(['copy-failed'])
  })

  it('leaves the storage empty, folders included, so the next start carries the earlier node into it once', async () => {
    const { fs, kept, deps } = page()
    const words: Imported[] = []
    expect(await importOffered(deps({ offered, files, words, failing: 'sub/keys.db' }))).toBe('failed')
    expect(await fs.readdir('.')).toEqual([])
    expect(kept.size).toBe(0)
    // The next start: the browser lends the same files, the copy now finishes, and the earlier node is in the storage once.
    expect(await importOffered(deps({ offered, files, words }))).toBe('imported')
    expect([...(await fs.readdir('.'))].sort()).toEqual(['blocks.db', 'sub'])
    expect(kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
    expect(words.map((word) => word.ok)).toEqual([false, true])
  })

  it('takes away nothing from storage it could not look at: nothing there is this attempt\'s', async () => {
    const { backend, fs, deps } = page()
    const own = await fs.open('blocks.db', 'w')
    await own.write({ position: 0, data: text('mine') })
    await own.close()
    const unreadable = { ...fs, stat: async (): Promise<never> => { throw new Error('the storage is not readable') } } as unknown as ImportDeps['fs']
    expect(await importOffered({ ...deps({ offered, files, words: [] }), fs: unreadable })).toBe('failed')
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('mine')
  })

  it('keeps its copy when the browser answers the word with an error, since the browser may already have let go of some of it', async () => {
    const { fs, kept, deps } = page()
    const why: CarryFailure[] = []
    expect(await importOffered({ ...deps({ offered, files, words: [], answers: 500 }), onFailure: (reason) => { why.push(reason) } })).toBe('failed')
    expect([...(await fs.readdir('.'))].sort()).toEqual([IMPORTING_MARK, 'blocks.db', 'sub'].sort())
    expect(kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
    expect(why).toEqual(['browser-not-told'])
  })

  it('takes the browser\'s copy again at the next start when it is still offered, and runs on its own when it is not', async () => {
    const first = page()
    expect(await importOffered(first.deps({ offered, files, words: [], answers: 500 }))).toBe('failed')
    expect(await importOffered(first.deps({ offered, files, words: [] }))).toBe('imported')
    expect([...(await first.fs.readdir('.'))].sort()).toEqual(['blocks.db', 'sub'])
    const second = page()
    expect(await importOffered(second.deps({ offered, files, words: [], answers: 500 }))).toBe('failed')
    expect(await importOffered(second.deps({ offered: 404, files, words: [] }))).toBe('none')
    expect([...(await second.fs.readdir('.'))].sort(), 'the copy is the node now, with no mark of a copy under way').toEqual(['blocks.db', 'sub'])
    expect(await importOffered(second.deps({ offered, files, words: [] })), 'and no later offer is written over it').toBe('apart')
    expect(second.kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
  })

  it('never writes over the node\'s own files: the earlier ones stay with the browser, which is told so, and the node may start', async () => {
    const { backend, fs, kept, deps } = page()
    const own = await fs.open('blocks.db', 'w')
    await own.write({ position: 0, data: text('mine') })
    await own.close()
    const words: Imported[] = []
    const why: CarryFailure[] = []
    expect(await importOffered({ ...deps({ offered, files, words }), onFailure: (reason) => { why.push(reason) } })).toBe('apart')
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('mine')
    expect(kept.size).toBe(0)
    expect(words).toEqual([{ ok: false, apart: true }])
    expect(why).toEqual([])
  })

  it('asks again for a file another program holds, and tells the browser nothing until it has it', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    const given = deps({ offered, files, words })
    const pauses: number[] = []
    let held = 2
    const fetch: ImportDeps['fetch'] = async (input, init) => input.startsWith(OFFER_FILE) && input.endsWith('blocks.db') && held-- > 0 ? new Response(null, { status: 404 }) : await given.fetch(input, init)
    expect(await importOffered({ ...given, fetch, sleep: async (ms) => { pauses.push(ms); expect(words).toEqual([]) } })).toBe('imported')
    expect(pauses).toEqual(COPY_WAITS_MS.slice(0, 2))
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('abcdef')
    expect(kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
    expect(words).toEqual([{ ok: true, files: offered.files }])
  })

  it('gives up on a file that never comes, with nothing left behind, and says so once', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    const pauses: number[] = []
    expect(await importOffered({ ...deps({ offered, files: { 'blocks.db': files['blocks.db'] }, words }), sleep: async (ms) => { pauses.push(ms) } })).toBe('failed')
    expect(pauses).toEqual(COPY_WAITS_MS)
    expect(backend.files.size).toBe(0)
    expect(kept.size).toBe(0)
    expect(words).toEqual([{ ok: false }])
  })

  it('redoes the copy again when a quit cuts the clearing of an interrupted one short', async () => {
    const { fs, deps } = page()
    await (await fs.open(IMPORTING_MARK, 'w')).close()
    for (const name of ['blocks.db', 'other.db']) await (await fs.open(name, 'w')).close()
    let removals = 0
    const cut = { ...fs, rm: async (...args: Parameters<typeof fs.rm>) => { if (++removals > 1) throw new Error('quit'); await fs.rm(...args) } }
    expect(await importOffered({ ...deps({ offered, files, words: [] }), fs: cut })).toBe('failed')
    expect(await importOffered(deps({ offered, files, words: [] }))).toBe('imported')
  })

  it('redoes a copy a quit cut short, from nothing', async () => {
    const { backend, fs, deps } = page()
    await (await fs.open(IMPORTING_MARK, 'w')).close()
    const half = await fs.open('blocks.db', 'w')
    await half.write({ position: 0, data: text('abc') })
    await half.close()
    const words: Imported[] = []
    expect(await importOffered(deps({ offered, files, words }))).toBe('imported')
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('abcdef')
    expect(backend.files.has(IMPORTING_MARK)).toBe(false)
  })

  it('refuses a list that is not one', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    expect(await importOffered(deps({ offered: 'garbage', files: {}, words }))).toBe('failed')
    expect(backend.files.size).toBe(0)
    expect(words).toEqual([{ ok: false }])
  })
})

describe('importing the earlier node\'s settings file', () => {
  const settingsText = JSON.stringify({ version: 1, values: { lookupService: false } })
  const lent = { files: { ...files, [NODE_SETTINGS_CARRY]: text(settingsText) } }
  const only: Offered = { files: [{ path: NODE_SETTINGS_CARRY, size: settingsText.length }], values: {} }

  it('gives the file to the page\'s settings, not to the node\'s storage, and says what it holds', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    const taken: string[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: only, words }), settings: (value) => { taken.push(value); return true } })).toBe('imported')
    expect(taken).toEqual([settingsText])
    expect(backend.files.size).toBe(0)
    expect(words).toEqual([{ ok: true, files: [{ path: NODE_SETTINGS_CARRY, size: settingsText.length }] }])
  })

  it('takes the settings of an offer that also lends the earlier node, and copies the node\'s files as before', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    const taken: string[] = []
    const both: Offered = { files: [...offered.files, ...only.files], values: offered.values }
    expect(await importOffered({ ...deps({ ...lent, offered: both, words }), settings: (value) => { taken.push(value); return true } })).toBe('imported')
    expect(taken).toEqual([settingsText])
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('abcdef')
    expect(kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
    expect(words).toHaveLength(1)
    expect(words[0]).toMatchObject({ ok: true })
  })

  it('does not touch a node\'s storage that already holds files when only settings are offered', async () => {
    const { backend, fs, deps } = page()
    await (await fs.open('own.db', 'w')).close()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: only, words }), settings: () => true })).toBe('imported')
    expect([...backend.files.keys()]).toEqual(['own.db'])
  })

  it('fails, and says it did not import, when the page cannot keep the settings: the browser keeps the file', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: only, words }), settings: () => false })).toBe('failed')
    expect(words).toEqual([{ ok: false }])
    expect(backend.files.size).toBe(0)
  })

  it('fails when the page is given no way to keep settings, rather than letting the browser delete a file nobody took', async () => {
    const { deps } = page()
    const words: Imported[] = []
    expect(await importOffered(deps({ ...lent, offered: only, words }))).toBe('failed')
    expect(words).toEqual([{ ok: false }])
  })
})

describe('importing the settings an earlier version kept in the browser\'s own file', () => {
  const values = { [EARLIER_SETTING_KEYS.lookupService]: 'false', [EARLIER_SETTING_KEYS.openPort]: 'false' }
  const only: Offered = { files: [], values }
  const settingsText = JSON.stringify({ version: 1, values: { publishRelay: '' } })

  it('gives the values to the page, not to the node\'s storage or its secrets, and says it holds what it was offered: no file to list', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    const taken: Array<Readonly<Record<string, string>>> = []
    expect(await importOffered({ ...deps({ files: {}, offered: only, words }), earlier: (offered) => { taken.push(offered); return true } })).toBe('imported')
    expect(taken).toEqual([values])
    expect(backend.files.size).toBe(0)
    expect(kept.size).toBe(0)
    expect(words).toEqual([{ ok: true, files: [] }])
  })

  it('takes them after the profile\'s own settings file, and beside the earlier node, whose files are copied as before and whose secret is kept as before', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    const order: string[] = []
    const both: Offered = { files: [...offered.files, { path: NODE_SETTINGS_CARRY, size: settingsText.length }], values: { ...offered.values, ...values } }
    expect(await importOffered({ ...deps({ files: { ...files, [NODE_SETTINGS_CARRY]: text(settingsText) }, offered: both, words }), settings: () => { order.push('file'); return true }, earlier: (taken) => { order.push(Object.keys(taken).sort().join()); return true } })).toBe('imported')
    expect(order).toEqual(['file', Object.values(EARLIER_SETTING_KEYS).filter((key) => key in values).sort().join()])
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('abcdef')
    expect([...kept.keys()]).toEqual([KEY_SECRET_NAME])
  })

  it('fails, says it did not import and leaves nothing behind when the page cannot keep them: the browser keeps its copy and offers it again', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ files, offered: { files: offered.files, values: { ...offered.values, ...values } }, words }), earlier: () => false })).toBe('failed')
    expect(words).toEqual([{ ok: false }])
    expect(backend.files.size).toBe(0)
    expect(kept.size).toBe(0)
  })

  it('fails when the page is given no way to keep them, rather than letting the browser take the value out of its file', async () => {
    const { deps } = page()
    const words: Imported[] = []
    expect(await importOffered(deps({ files: {}, offered: only, words }))).toBe('failed')
    expect(words).toEqual([{ ok: false }])
  })
})

describe('importing the names sites kept put again', () => {
  const namesText = JSON.stringify({ v: 1, held: [] })
  const lent = { files: { ...files, [KEPT_NAMES_CARRY_PATH]: text(namesText) } }
  const only: Offered = { files: [{ path: KEPT_NAMES_CARRY_PATH, size: namesText.length }], values: {} }
  const both: Offered = { files: [...offered.files, ...only.files], values: offered.values }

  it('gives the file to the page\'s book, not to the node\'s storage, and says what it holds', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    const taken: string[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: only, words }), keptNames: async (value) => { taken.push(value); return 'carried' } })).toBe('imported')
    expect(taken).toEqual([namesText])
    expect(backend.files.size).toBe(0)
    expect(words).toEqual([{ ok: true, files: [{ path: KEPT_NAMES_CARRY_PATH, size: namesText.length }] }])
  })

  it('lets the node start, and leaves the names with the browser, when the page cannot keep them: nothing is said held and the node stays up', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    const failures: CarryFailure[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: only, words }), keptNames: async () => 'failed', onFailure: (why) => { failures.push(why) } })).toBe('none')
    expect(words).toEqual([{ ok: false }])
    expect(failures).toEqual([])
    expect(backend.files.size).toBe(0)
  })

  it('does the same when the page throws while keeping them, when it has no way to keep them, and when the file does not arrive', async () => {
    for (const keptNames of [async (): Promise<'carried'> => { throw new Error('one record cannot be read') }, undefined]) {
      const { deps } = page()
      const words: Imported[] = []
      expect(await importOffered({ ...deps({ ...lent, offered: only, words }), ...(keptNames !== undefined && { keptNames }) })).toBe('none')
      expect(words).toEqual([{ ok: false }])
    }
    const { deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ files: {}, offered: only, words }), keptNames: async () => 'carried' })).toBe('none')
    expect(words).toEqual([{ ok: false }])
  })

  it('carries the earlier node as before when the names fail, and says it holds the node\'s files alone', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: both, words }), keptNames: async () => 'failed' })).toBe('imported')
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('abcdef')
    expect(kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
    expect(words).toEqual([{ ok: true, files: [{ path: 'blocks.db', size: 6 }, { path: 'sub/keys.db', size: 3 }] }])
  })
})

describe('importing the word of whether the node held something published', () => {
  const wordText = JSON.stringify({ v: 1, held: true })
  const lent = { files: { ...files, [PUBLISHING_CARRY_PATH]: text(wordText) } }
  const only: Offered = { files: [{ path: PUBLISHING_CARRY_PATH, size: wordText.length }], values: {} }
  const both: Offered = { files: [...offered.files, ...only.files], values: offered.values }

  it('gives the word to the page, not to the node\'s storage, and says what it holds', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    const taken: string[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: only, words }), publishing: (value) => { taken.push(value); return true } })).toBe('imported')
    expect(taken).toEqual([wordText])
    expect(backend.files.size).toBe(0)
    expect(words).toEqual([{ ok: true, files: [{ path: PUBLISHING_CARRY_PATH, size: wordText.length }] }])
  })

  it('lets the node start, and leaves the word with the browser, when the page cannot keep it or has no way to or the file does not arrive', async () => {
    for (const publishing of [(): boolean => false, (): never => { throw new Error('the storage is blocked') }, undefined]) {
      const { backend, deps } = page()
      const words: Imported[] = []
      const failures: CarryFailure[] = []
      expect(await importOffered({ ...deps({ ...lent, offered: only, words }), ...(publishing !== undefined && { publishing }), onFailure: (why) => { failures.push(why) } })).toBe('none')
      expect(words).toEqual([{ ok: false }])
      expect(failures).toEqual([])
      expect(backend.files.size).toBe(0)
    }
    const { deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ files: {}, offered: only, words }), publishing: () => true })).toBe('none')
    expect(words).toEqual([{ ok: false }])
  })

  it('carries the earlier node as before when the word fails, and says it holds the node\'s files alone', async () => {
    const { backend, kept, deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: both, words }), publishing: () => false })).toBe('imported')
    expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('abcdef')
    expect(kept.get(KEY_SECRET_NAME)).toBe('c2VhbGVk')
    expect(words).toEqual([{ ok: true, files: [{ path: 'blocks.db', size: 6 }, { path: 'sub/keys.db', size: 3 }] }])
  })

  it('says the word held beside the earlier node\'s files when both are taken', async () => {
    const { deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: both, words }), publishing: () => true })).toBe('imported')
    expect(words).toEqual([{ ok: true, files: [{ path: 'blocks.db', size: 6 }, { path: 'sub/keys.db', size: 3 }, { path: PUBLISHING_CARRY_PATH, size: wordText.length }] }])
  })
})

describe('importing the ids a Delete of an earlier version could not let go of', () => {
  const endedText = JSON.stringify({ v: 1, ended: ['a'.repeat(43)] })
  const lent = { files: { ...files, [KEYED_CARRY_PATH]: text(endedText) } }
  const only: Offered = { files: [{ path: KEYED_CARRY_PATH, size: endedText.length }], values: {} }

  it('gives the ids to the page, not to the node\'s storage, and says what it holds', async () => {
    const { backend, deps } = page()
    const words: Imported[] = []
    const taken: string[] = []
    expect(await importOffered({ ...deps({ ...lent, offered: only, words }), keyed: async (value) => { taken.push(value); return 'carried' } })).toBe('imported')
    expect(taken).toEqual([endedText])
    expect(backend.files.size).toBe(0)
    expect(words).toEqual([{ ok: true, files: [{ path: KEYED_CARRY_PATH, size: endedText.length }] }])
  })

  it('lets the node start, and leaves the file with the browser, when the page cannot write them down or has no way to or the file does not arrive', async () => {
    for (const keyed of [async (): Promise<'failed'> => 'failed', async (): Promise<never> => { throw new Error('the storage is blocked') }, undefined]) {
      const { backend, deps } = page()
      const words: Imported[] = []
      expect(await importOffered({ ...deps({ ...lent, offered: only, words }), ...(keyed !== undefined && { keyed }) })).toBe('none')
      expect(words).toEqual([{ ok: false }])
      expect(backend.files.size).toBe(0)
    }
    const { deps } = page()
    const words: Imported[] = []
    expect(await importOffered({ ...deps({ files: {}, offered: only, words }), keyed: async () => 'carried' })).toBe('none')
    expect(words).toEqual([{ ok: false }])
  })
})
