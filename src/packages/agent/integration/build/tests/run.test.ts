import * as esbuild from 'esbuild-wasm'
import { afterAll, describe, expect, it } from 'vitest'
import { runBuild } from '../run.js'
import type { Bundled, CuratedSources } from '../run.js'
import type { SiteFile } from '../protocol.js'

afterAll(async () => { await esbuild.stop() })

const PREACT = 'export const h = (type, props, ...children) => ({ type, props, children })\nexport const Fragment = Symbol("fragment")\nexport function render (vnode, into) { into.textContent = JSON.stringify(vnode) }\n'
const HOOKS = 'import { h } from "preact"\nexport const useThing = () => h("thing", null)\n'

const curated = (failed: string[] = []): CuratedSources => ({
  specifiers: ['preact', 'preact/hooks'],
  sources: new Map([['preact', PREACT], ['preact/hooks', HOOKS]]),
  failed: new Set(failed)
})

const site = (files: Record<string, string>): SiteFile[] => Object.entries(files).map(([path, text]) => ({ path, text }))

const build = async (files: Record<string, string>, entry = 'src/main.jsx', set = curated()): Promise<Bundled> =>
  await runBuild(esbuild, { entry, files: site(files), curated: set })

const problemsOf = (outcome: Bundled): Array<{ kind: string, words: string }> => outcome.ok ? [] : [...outcome.problems]

describe('a build of a site', () => {
  it('bundles the entry with the files it imports and the package of the set it names, into one script', async () => {
    const outcome = await build({
      'src/main.jsx': 'import { h, render } from "preact"\nimport { label } from "./label"\nrender(<p>{label}</p>, document.body)\n',
      'src/label.js': 'export const label = "hello"\n'
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.outputs.map((file) => file.path)).toEqual(['main.js'])
    const script = outcome.outputs[0]?.text ?? ''
    expect(script).toContain('"hello"')
    expect(script).toContain('function render')
    expect(script).not.toContain('import ')
  })

  it('serves a package of the set to another package of the set', async () => {
    const outcome = await build({ 'src/main.jsx': 'import { useThing } from "preact/hooks"\nconsole.log(useThing())\n' })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.outputs[0]?.text).toContain('useThing')
  })

  it('makes a style sheet of what a script imports, beside the script', async () => {
    const outcome = await build({ 'src/main.jsx': 'import "./look.css"\nconsole.log(1)\n', 'src/look.css': 'body { color: navy; }\n' })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.outputs.map((file) => file.path).sort()).toEqual(['main.css', 'main.js'])
  })

  it('leaves a picture written in the style sheet and a reference to a shape of the page as they are', async () => {
    const picture = 'data:image/png;base64,iVBORw0KGgo='
    const outcome = await build({ 'src/main.jsx': 'import "./look.css"\n', 'src/look.css': `body { background: url("${picture}"); }\nsvg { fill: url(#shade); }\n` })
    expect(problemsOf(outcome)).toEqual([])
    if (!outcome.ok) return
    const styles = outcome.outputs.find((file) => file.path === 'main.css')?.text ?? ''
    expect(styles).toContain(picture)
    expect(styles).toContain('#shade')
  })

  it('reads a file that is not a script by what its name says it is', async () => {
    const outcome = await build({ 'src/main.jsx': 'import data from "./data.json"\nimport note from "./note.txt"\nconsole.log(data.a, note)\n', 'src/data.json': '{"a": 42}', 'src/note.txt': 'plain words' })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) expect(outcome.outputs[0]?.text).toContain('plain words')
  })
})

describe('what the resolver refuses, seen as a failed build', () => {
  it('fails an import of a package outside the set, naming the package and saying it is not in the set', async () => {
    const outcome = await build({ 'src/main.jsx': 'import _ from "lodash"\nconsole.log(_)\n' })
    expect(outcome.ok).toBe(false)
    const [problem] = problemsOf(outcome)
    expect(problem?.kind).toBe('import')
    expect(problem?.words).toContain('"lodash"')
    expect(problem?.words).toContain('not in the set')
  })

  it('fails an import that leaves the site\'s folder, however it is spelled, and reads no file for it', async () => {
    for (const specifier of ['../../outside', '../../../etc/passwd', '/etc/passwd', './x/../../../escape']) {
      const outcome = await build({ 'src/main.jsx': `import x from "${specifier}"\nconsole.log(x)\n`, 'outside.js': 'export default "SECRET"' })
      expect(outcome.ok, specifier).toBe(false)
      expect(JSON.stringify(outcome), specifier).not.toContain('SECRET')
    }
  })

  it('fails an address, an inline data module and a node builtin instead of leaving them in the script', async () => {
    for (const specifier of ['https://cdn.example/x.js', 'data:text/javascript,export default 1', 'node:fs', 'fs']) {
      const outcome = await build({ 'src/main.jsx': `import x from "${specifier}"\nconsole.log(x)\n` })
      expect(outcome.ok, specifier).toBe(false)
    }
  })

  it('fails a dynamic import and a require the same way', async () => {
    expect((await build({ 'src/main.jsx': 'import("left-pad").then(console.log)\n' })).ok).toBe(false)
    expect((await build({ 'src/main.jsx': 'const x = require("left-pad")\nconsole.log(x)\n' })).ok).toBe(false)
  })

  it('fails an address inside a style sheet', async () => {
    const outcome = await build({ 'src/main.jsx': 'import "./look.css"\n', 'src/look.css': '@import "https://fonts.example/f.css";\nbody { background: url(https://img.example/a.png); }\n' })
    expect(outcome.ok).toBe(false)
  })

  it('fails a file of a kind it cannot read, in words that list the kinds', async () => {
    const outcome = await build({ 'src/main.jsx': 'import logo from "./logo.png"\nconsole.log(logo)\n', 'src/logo.png': 'not text' })
    expect(outcome.ok).toBe(false)
    expect(problemsOf(outcome)[0]?.words).toContain('a build reads .js, .jsx, .mjs, .ts, .tsx, .json, .css and .txt files only')
  })

  it('fails with the check, not the import, when a package of the set failed its pin', async () => {
    const outcome = await build({ 'src/main.jsx': 'import { h } from "preact"\nconsole.log(h)\n' }, 'src/main.jsx', curated(['preact']))
    expect(outcome.ok).toBe(false)
    expect(problemsOf(outcome)[0]?.kind).toBe('check')
  })

  it('still builds a site that needs nothing from a package that failed its pin', async () => {
    expect((await build({ 'src/main.jsx': 'console.log(1)\n' }, 'src/main.jsx', curated(['preact']))).ok).toBe(true)
  })

  it('fails an entry that is not a file of the site', async () => {
    const outcome = await build({ 'src/other.js': 'console.log(1)\n' })
    expect(outcome.ok).toBe(false)
    expect(problemsOf(outcome)[0]?.words).toContain('site.json')
  })
})

describe('the site\'s own mistakes', () => {
  it('are named by file, line and column', async () => {
    const outcome = await build({ 'src/main.jsx': 'const a = 1\nconst b = (\n' })
    expect(outcome.ok).toBe(false)
    const [problem] = problemsOf(outcome)
    expect(problem?.kind).toBe('source')
    expect(problem?.words).toMatch(/^src\/main\.jsx:\d+:\d+: /)
  })

  it('are listed once each and at most five', async () => {
    const lines = Array.from({ length: 12 }, (_, at) => `import a${String(at)} from "missing${String(at)}"`).join('\n')
    const outcome = await build({ 'src/main.jsx': `${lines}\n` })
    expect(outcome.ok).toBe(false)
    expect(problemsOf(outcome).length).toBeLessThanOrEqual(5)
    expect(new Set(problemsOf(outcome).map((problem) => problem.words)).size).toBe(problemsOf(outcome).length)
  })
})
