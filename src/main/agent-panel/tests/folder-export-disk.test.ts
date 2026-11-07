import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diskFs } from '../folder-export-disk.js'
import { planExport, saveToFolder } from '../folder-export.js'

let base: string
let folder: string
let outside: string

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'orivon-export-'))
  folder = join(base, 'picked')
  outside = join(base, 'outside')
  mkdirSync(folder)
  mkdirSync(outside)
})
afterEach(() => { rmSync(base, { recursive: true, force: true }) })

const plan = (...paths: string[]): { path: string, text: string }[] => {
  const planned = planExport(paths.map((path) => ({ path, text: `text of ${path}` })))
  if (!planned.ok) throw new Error(planned.words)
  return [...planned.files]
}
const tree = (root: string, prefix = ''): string[] => readdirSync(root, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? [`${prefix}${entry.name}/`, ...tree(join(root, entry.name), `${prefix}${entry.name}/`)] : [`${prefix}${entry.name}`]).sort()

describe('saving to a folder on a real disk', () => {
  it('writes exactly the files, as they are, and nothing else', async () => {
    const result = await saveToFolder(folder, plan('index.html', 'css/site.css', 'a/b/c.txt'), diskFs)
    expect(result).toEqual({ ok: true, written: 3 })
    expect(tree(folder)).toEqual(['a/', 'a/b/', 'a/b/c.txt', 'css/', 'css/site.css', 'index.html'])
    expect(readFileSync(join(folder, 'css', 'site.css'), 'utf8')).toBe('text of css/site.css')
    expect(tree(outside)).toEqual([])
  })

  it('writes the text byte for byte, line ends and multi-byte characters included', async () => {
    const text = 'one\r\ntwo\né中😀 end'
    expect(await saveToFolder(folder, [{ path: 'text.txt', text }], diskFs)).toEqual({ ok: true, written: 1 })
    expect(readFileSync(join(folder, 'text.txt'), 'utf8')).toBe(text)
  })

  it('overwrites nothing: a file already there refuses the whole save and is left as it was', async () => {
    writeFileSync(join(folder, 'b.txt'), 'mine')
    const result = await saveToFolder(folder, plan('a.txt', 'b.txt'), diskFs)
    expect(result).toMatchObject({ ok: false, outcome: 'refused' })
    expect(readFileSync(join(folder, 'b.txt'), 'utf8')).toBe('mine')
    expect(existsSync(join(folder, 'a.txt'))).toBe(false)
  })

  it('does not follow a link at the place of a file, even one that leads nowhere', async () => {
    symlinkSync(join(outside, 'target.txt'), join(folder, 'a.txt'))
    const result = await saveToFolder(folder, plan('a.txt'), diskFs)
    expect(result).toMatchObject({ ok: false, outcome: 'refused' })
    expect(existsSync(join(outside, 'target.txt'))).toBe(false)
    expect(lstatSync(join(folder, 'a.txt')).isSymbolicLink()).toBe(true)
  })

  it('does not follow a link at the place of a folder, so nothing lands outside', async () => {
    symlinkSync(outside, join(folder, 'sub'), 'dir')
    const result = await saveToFolder(folder, plan('top.txt', 'sub/x.txt'), diskFs)
    expect(result).toMatchObject({ ok: false, outcome: 'refused' })
    expect(tree(outside)).toEqual([])
    expect(existsSync(join(folder, 'top.txt'))).toBe(false)
  })

  it('writes into the folder a link to the folder leads to, and not beside it', async () => {
    const link = join(base, 'link')
    symlinkSync(folder, link, 'dir')
    expect(await saveToFolder(link, plan('a.txt'), diskFs)).toEqual({ ok: true, written: 1 })
    expect(tree(folder)).toEqual(['a.txt'])
  })

  it('refuses a place that is a file, and one that is not there', async () => {
    writeFileSync(join(base, 'file'), 'x')
    expect(await saveToFolder(join(base, 'file'), plan('a.txt'), diskFs)).toMatchObject({ ok: false, outcome: 'refused' })
    expect(await saveToFolder(join(base, 'nowhere'), plan('a.txt'), diskFs)).toMatchObject({ ok: false, outcome: 'refused' })
  })

  it('leaves the folder as it was when a write fails part-way', async () => {
    mkdirSync(join(folder, 'kept'))
    writeFileSync(join(folder, 'kept', 'old.txt'), 'old')
    const files = plan('kept/a.txt', 'made/b.txt', 'z.txt')
    mkdirSync(join(folder, 'made'))
    rmSync(join(folder, 'made'), { recursive: true })
    const failing = { ...diskFs, writeNew: async (path: string, text: string) => { if (path.endsWith('z.txt')) throw new Error('disk full'); await diskFs.writeNew(path, text) } }
    const result = await saveToFolder(folder, files, failing)
    expect(result).toMatchObject({ ok: false, outcome: 'failed' })
    expect(tree(folder)).toEqual(['kept/', 'kept/old.txt'])
  })
})
