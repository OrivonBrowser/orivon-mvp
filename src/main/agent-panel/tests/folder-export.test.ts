import { join, sep, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isInside, planExport, saveToFolder } from '../folder-export.js'
import type { EntryKind, FolderFs } from '../folder-export.js'
import { MAX_FILE_BYTES, MAX_SAVE_FILES } from '../folder-rules.js'

const files = (...paths: string[]): { path: string, text: string }[] => paths.map((path) => ({ path, text: `text of ${path}` }))
const refusal = (input: unknown): string => {
  const plan = planExport(input)
  if (plan.ok) throw new Error('the plan was not refused')
  return plan.words
}

describe('the files that may be saved as a folder', () => {
  it('are a list of files within the bounds, and come back as they were sent', () => {
    expect(planExport(files('index.html', 'css/site.css', 'a/b/c/d.txt'))).toEqual({ ok: true, files: files('index.html', 'css/site.css', 'a/b/c/d.txt') })
    expect(planExport([{ path: 'a.txt', text: '', extra: 'dropped' }])).toEqual({ ok: true, files: [{ path: 'a.txt', text: '' }] })
  })

  it('are refused when they are not a list, or a list of nothing, or more than one save holds', () => {
    for (const input of [undefined, null, 'a.txt', 7, {}, { length: 1 }]) expect(refusal(input), String(input)).toBe('The files to save were not a list.')
    expect(refusal([])).toBe('There are no files to save.')
    expect(refusal(Array.from({ length: MAX_SAVE_FILES + 1 }, (_each, index) => ({ path: `f${String(index)}.txt`, text: '' })))).toContain('and more were sent')
    expect(planExport(Array.from({ length: MAX_SAVE_FILES }, (_each, index) => ({ path: `f${String(index)}.txt`, text: '' }))).ok).toBe(true)
  })

  it('are refused when a file has no text or no name', () => {
    for (const each of [null, 'a.txt', 7, {}, { path: 'a.txt' }, { text: 'x' }, { path: 3, text: 'x' }, { path: 'a.txt', text: 3 }]) expect(refusal([each]), JSON.stringify(each)).toBe('A file to save had no name or no text.')
  })

  it('are refused for each kind of name a save refuses, with words that never repeat the name', () => {
    const names = ['', '..', '../x', 'a/../x', 'a/..', '/x', '\\x', 'a\\b', 'C:x', 'C:/x', 'a//b', 'a/', './', 'a/./b', 'CON', 'con.txt', 'a/NUL', 'LPT1.log', 'x.', 'x ', 'a/b./c', 'a<b', 'a:b', 'a|b', 'a?b', 'a*b', 'a"b', 'a\nb', 'a\u0000b', 'a\u202eb', 'x'.repeat(65), 'a/'.repeat(6) + 'f', 'x'.repeat(121)]
    for (const name of names) {
      const words = refusal([{ path: name, text: 'x' }])
      expect(words, JSON.stringify(name)).toMatch(/^A file has a name that is not saved to a folder\./)
      if (name.length > 3 && name !== 'CON') expect(words, JSON.stringify(name)).not.toContain(name)
    }
  })

  it('are refused when a name is not in its plain form', () => {
    expect(refusal([{ path: './a.txt', text: 'x' }])).toBe('A file has a name that is not in its plain form: composed characters, and no ./ in front.')
    expect(refusal([{ path: 'e\u0301.txt', text: 'x' }])).toBe('A file has a name that is not in its plain form: composed characters, and no ./ in front.')
    expect(planExport([{ path: '\u00e9.txt', text: 'x' }]).ok).toBe(true)
  })

  it('are refused for a name or a text of any length, with the same words', () => {
    expect(refusal([{ path: 'a'.repeat(5_000_000), text: 'x' }])).toContain('at most 120 characters')
    expect(refusal([{ path: 'a.txt', text: 'x'.repeat(5_000_000) }])).toContain('at most 128 KiB')
  })

  it('are refused when two files share a name, or names that one computer keeps as one, or a name that is a folder of another', () => {
    expect(refusal(files('a.txt', 'a.txt'))).toBe('Two files have the same name.')
    expect(refusal(files('Site.css', 'site.CSS'))).toContain('letter case')
    expect(refusal(files('a', 'a/b.txt'))).toContain('already has the name of a folder')
    expect(refusal(files('a/b.txt', 'a'))).toContain('A folder already has the name')
  })

  it('are refused when a file is too big, has a NUL, or all of them together are too much', () => {
    expect(refusal([{ path: 'big.txt', text: 'x'.repeat(MAX_FILE_BYTES + 1) }])).toContain('at most')
    expect(refusal([{ path: 'bytes.txt', text: '\u00e9'.repeat(MAX_FILE_BYTES / 2 + 1) }])).toContain('at most')
    expect(refusal([{ path: 'nul.txt', text: 'a\u0000b' }])).toContain('NUL')
    expect(planExport([{ path: 'edge.txt', text: 'x'.repeat(MAX_FILE_BYTES) }]).ok).toBe(true)
    const sixteen = Array.from({ length: 17 }, (_each, index) => ({ path: `f${String(index)}.txt`, text: 'x'.repeat(MAX_FILE_BYTES) }))
    expect(refusal(sixteen)).toContain('in all')
  })
})

/** A file system in memory: what is held, what was written, and the failures a test asks for. */
function memory (held: Record<string, EntryKind> = { '/pick': 'directory' }, options: { failWrite?: string, realpaths?: Record<string, string> } = {}): FolderFs & { entries: Map<string, EntryKind>, texts: Map<string, string>, removed: string[] } {
  const entries = new Map<string, EntryKind>(Object.entries(held))
  const texts = new Map<string, string>()
  const removed: string[] = []
  return {
    entries,
    texts,
    removed,
    kindOf: async (path) => entries.get(path) ?? null,
    realpath: async (path) => options.realpaths?.[path] ?? path,
    makeDirectory: async (path) => { entries.set(path, 'directory') },
    writeNew: async (path, text) => {
      if (entries.has(path)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
      // A disk that fills up has created the file before it fails.
      if (path === options.failWrite) {
        entries.set(path, 'file')
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      }
      entries.set(path, 'file')
      texts.set(path, text)
    },
    removeFile: async (path) => { entries.delete(path); texts.delete(path); removed.push(path) },
    removeDirectory: async (path) => { entries.delete(path); removed.push(path) }
  }
}

const at = (...parts: string[]): string => join('/pick', ...parts)

describe('writing the files into the folder', () => {
  it('writes each file as it is, makes the folders it needs and says how many', async () => {
    const fs = memory()
    const result = await saveToFolder('/pick', files('index.html', 'css/site.css', 'a/b/c.txt'), fs)
    expect(result).toEqual({ ok: true, written: 3 })
    expect([...fs.texts.keys()].sort()).toEqual([at('a', 'b', 'c.txt'), at('css', 'site.css'), at('index.html')])
    expect(fs.texts.get(at('css', 'site.css'))).toBe('text of css/site.css')
    expect([...fs.entries].filter(([, kind]) => kind === 'directory').map(([path]) => path).sort()).toEqual(['/pick', at('a'), at('a', 'b'), at('css')])
  })

  it('writes into a folder that exists already, and keeps it', async () => {
    const fs = memory({ '/pick': 'directory', [at('css')]: 'directory' })
    expect(await saveToFolder('/pick', files('css/site.css'), fs)).toEqual({ ok: true, written: 1 })
    expect(fs.entries.get(at('css'))).toBe('directory')
  })

  it('refuses, and writes nothing, when the place is not a folder or cannot be opened', async () => {
    for (const kind of ['file', 'link', 'other'] as const) {
      const fs = memory({ '/pick': kind })
      expect(await saveToFolder('/pick', files('a.txt'), fs), kind).toEqual({ ok: false, outcome: 'refused', words: 'That is not a folder.' })
      expect(fs.texts.size).toBe(0)
    }
    expect(await saveToFolder('/missing', files('a.txt'), memory())).toEqual({ ok: false, outcome: 'refused', words: 'That is not a folder.' })
    const broken: FolderFs = { ...memory(), realpath: async () => { throw new Error('denied') } }
    expect(await saveToFolder('/pick', files('a.txt'), broken)).toEqual({ ok: false, outcome: 'refused', words: 'That folder could not be opened.' })
  })

  it('refuses every file that would land outside the folder, even one that was not checked before', async () => {
    for (const path of ['../escape.txt', 'a/../../escape.txt', '..', 'a/b/../../../x']) {
      const fs = memory()
      const result = await saveToFolder('/pick', files('fine.txt', path), fs)
      expect(result, path).toEqual({ ok: false, outcome: 'refused', words: 'A file would land outside the folder, so nothing was saved.' })
      expect(fs.texts.size, path).toBe(0)
    }
  })

  it('refuses, and writes nothing, when a file is already there, whatever it is', async () => {
    for (const kind of ['file', 'directory', 'link', 'other'] as const) {
      const fs = memory({ '/pick': 'directory', [at('b.txt')]: kind })
      const result = await saveToFolder('/pick', files('a.txt', 'b.txt', 'c.txt'), fs)
      expect(result, kind).toMatchObject({ ok: false, outcome: 'refused' })
      expect(fs.texts.size, kind).toBe(0)
      expect(fs.entries.get(at('b.txt')), kind).toBe(kind)
    }
  })

  it('refuses, and writes nothing, when a link or a file stands where a folder is needed', async () => {
    for (const kind of ['link', 'file', 'other'] as const) {
      const fs = memory({ '/pick': 'directory', [at('sub')]: kind })
      const result = await saveToFolder('/pick', files('a.txt', 'sub/x.txt'), fs)
      expect(result, kind).toMatchObject({ ok: false, outcome: 'refused' })
      expect(result.ok ? '' : result.words, kind).toContain(kind === 'link' ? 'holds a link named sub' : 'holds a file named sub')
      expect(fs.texts.size, kind).toBe(0)
      expect(fs.entries.get(at('sub')), kind).toBe(kind)
    }
  })

  it('removes what it wrote, and the folders it made but not the ones that were there, when it stops part-way', async () => {
    const fs = memory({ '/pick': 'directory', [at('old')]: 'directory' }, { failWrite: at('new', 'z.txt') })
    const result = await saveToFolder('/pick', files('old/a.txt', 'b.txt', 'new/z.txt'), fs)
    expect(result).toEqual({ ok: false, outcome: 'failed', words: 'Saving stopped part-way, so what was written was removed and nothing was saved.' })
    expect(fs.texts.size).toBe(0)
    expect(fs.entries.get(at('old'))).toBe('directory')
    expect(fs.entries.has(at('new'))).toBe(false)
    expect(fs.entries.has(at('b.txt'))).toBe(false)
  })

  it('removes the half-written file of the write that failed', async () => {
    const fs = memory({ '/pick': 'directory' }, { failWrite: at('new', 'z.txt') })
    expect(await saveToFolder('/pick', files('new/z.txt'), fs)).toMatchObject({ ok: false, outcome: 'failed' })
    expect(fs.entries.has(at('new', 'z.txt'))).toBe(false)
    expect(fs.entries.has(at('new'))).toBe(false)
  })

  it('leaves a file that someone else put there while it was saving', async () => {
    const fs = memory()
    const write = fs.writeNew
    const late: FolderFs = { ...fs, writeNew: async (path, text) => { fs.entries.set(at('b.txt'), 'file'); await write(path, text) } }
    expect(await saveToFolder('/pick', files('a.txt', 'b.txt'), late)).toMatchObject({ ok: false, outcome: 'failed' })
    expect(fs.entries.get(at('b.txt'))).toBe('file')
    expect(fs.entries.has(at('a.txt'))).toBe(false)
  })

  it('stops, and removes what it made, when a folder it made turns out to lead outside the folder', async () => {
    const fs = memory({ '/pick': 'directory' }, { realpaths: { [at('sub')]: '/elsewhere/sub' } })
    const result = await saveToFolder('/pick', files('top.txt', 'sub/x.txt'), fs)
    expect(result).toMatchObject({ ok: false, outcome: 'failed' })
    expect(fs.texts.size).toBe(0)
    expect(fs.entries.has(at('sub'))).toBe(false)
  })

  it('reads the folder as the disk names it: a folder reached through a link is written where the link leads', async () => {
    const fs = memory({ '/link': 'directory', '/real': 'directory' }, { realpaths: { '/link': '/real' } })
    expect(await saveToFolder('/link', files('a.txt'), fs)).toEqual({ ok: true, written: 1 })
    expect([...fs.texts.keys()]).toEqual([join('/real', 'a.txt')])
  })

  it('reports a disk it cannot read as a failure, with nothing written', async () => {
    const fs = { ...memory(), kindOf: async (path: string) => { if (path !== '/pick') throw new Error('io'); return 'directory' as const } }
    expect(await saveToFolder('/pick', files('a.txt'), fs)).toEqual({ ok: false, outcome: 'failed', words: 'The folder could not be read. Nothing was saved.' })
  })
})

describe('whether a place is inside a folder', () => {
  it('is yes for anything below it, and no for the folder itself, a sibling that shares its start, and anything above', () => {
    expect(isInside('/pick', '/pick/a')).toBe(true)
    expect(isInside('/pick', '/pick/a/b')).toBe(true)
    expect(isInside('/pick', '/pick')).toBe(false)
    expect(isInside('/pick', '/pick2/a')).toBe(false)
    expect(isInside('/pick', '/')).toBe(false)
    expect(isInside('/pick', `/pick${sep}..${sep}x`)).toBe(false)
  })

  it('is no for another drive on Windows, where a path from one drive to another has no way back', () => {
    expect(isInside('C:\\pick', 'C:\\pick\\a', win32)).toBe(true)
    expect(isInside('C:\\pick', 'D:\\pick\\a', win32)).toBe(false)
    expect(isInside('C:\\pick', 'C:\\other', win32)).toBe(false)
  })
})
