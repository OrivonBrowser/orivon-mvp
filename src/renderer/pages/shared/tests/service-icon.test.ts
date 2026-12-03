import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { describeBuiltins } from '../../../../main/integrations/builtins/index.js'
import { BUILTIN_PACKAGES } from '../../../../main/integrations/builtins/packages.js'
import { builtinEnv } from '../../../../main/integrations/seed-builtins.js'
import { MODEL_KIND_MARKS } from '../../../../main/standards/models-view.js'
import { SERVICE_MARKS, serviceMark, vettedIcon } from '../service-icon.js'

const FOLDER = new URL('../../../assets/integrations/', import.meta.url)
const fileOf = (id: string): string => fileURLToPath(SERVICE_MARKS[id] as string)
const files = readdirSync(FOLDER).filter((name) => name !== 'README.md')
const named = new Set([
  ...describeBuiltins(builtinEnv()).flatMap((row) => row.icon === undefined ? [] : [row.icon]),
  ...BUILTIN_PACKAGES.flatMap((each) => each.mark === undefined ? [] : [each.mark]),
  ...Object.values(MODEL_KIND_MARKS)
])

describe('serviceMark', () => {
  it('is nothing for a row that names no mark, so the letter tile is drawn', () => {
    expect(serviceMark(undefined)).toBeUndefined()
  })

  it('is nothing for an id this build does not bundle, whatever it looks like', () => {
    for (const id of ['', 'unknown', 'constructor', '__proto__', 'toString', '../logo', 'https://site.example/mark.png']) expect(serviceMark(id), id).toBeUndefined()
  })

  it('is the address of the file an id names', () => {
    expect(serviceMark('ens')).toBe(SERVICE_MARKS['ens'])
    expect(basename(fileOf('helios'))).toBe('helios.png')
  })
})

describe('the bundled marks', () => {
  it('have a file for every id a built-in names', () => {
    expect([...named].filter((id) => serviceMark(id) === undefined || !existsSync(fileOf(id)))).toEqual([])
  })

  it('are each named by a built-in, so none is bundled for nothing', () => {
    expect(Object.keys(SERVICE_MARKS).filter((id) => !named.has(id))).toEqual([])
  })

  it('leave no file in the folder that no id points at', () => {
    const pointed = new Set(Object.keys(SERVICE_MARKS).map((id) => basename(fileOf(id))))
    expect(files.filter((name) => !pointed.has(name))).toEqual([])
  })

  it('are each recorded in the README with where it came from', () => {
    const readme = readFileSync(new URL('README.md', FOLDER), 'utf8')
    expect(files.filter((name) => !readme.includes(`\`${name}\``))).toEqual([])
    expect(readme).toContain('belong to their owners')
  })

  it('are small: a PNG under the size Vite inlines, and no file that weighs a page down', () => {
    for (const name of files) {
      const bytes = statSync(new URL(name, FOLDER)).size
      expect(bytes, name).toBeLessThanOrEqual(name.endsWith('.png') ? 4096 : 12_288)
    }
  })

  it('are images only: a PNG by its signature, an SVG with no script, no foreign content and no address to fetch', () => {
    for (const name of files) {
      const bytes = readFileSync(new URL(name, FOLDER))
      if (name.endsWith('.png')) {
        expect([...bytes.subarray(0, 8)], name).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        continue
      }
      expect(name.endsWith('.svg'), name).toBe(true)
      const text = bytes.toString('utf8')
      expect(text, name).toMatch(/^<svg[\s>]/)
      expect(text, name).not.toMatch(/<script|<foreignObject|<!DOCTYPE|<!ENTITY|javascript:|\son[a-z]+\s*=|(?:href|src)\s*=\s*["'](?!#)|url\(\s*["']?(?!#)/i)
    }
  })
})

describe('vettedIcon', () => {
  it('passes the data URLs main builds for an installed integration\'s icon', () => {
    for (const type of ['png', 'webp', 'x-icon', 'svg+xml']) expect(vettedIcon(`data:image/${type};base64,AAAA`)).toBe(`data:image/${type};base64,AAAA`)
  })

  it('passes nothing else: no address, no other type, no unencoded payload, nothing after the data', () => {
    for (const url of [undefined, '', 'https://a.example/i.png', 'data:image/jpeg;base64,AAAA', 'data:text/html;base64,AAAA', 'data:image/svg+xml,<svg/>', 'data:image/png;base64,AA" onerror="x', 'data:image/png;base64,AAAA\nhttps://a.example', 'javascript:1']) expect(vettedIcon(url), String(url)).toBeUndefined()
  })
})
