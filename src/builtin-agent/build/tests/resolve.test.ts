import { describe, expect, it } from 'vitest'
import { resolveImport } from '../resolve.js'
import type { ResolveView } from '../resolve.js'

const view = (files: string[], failed: string[] = []): ResolveView => ({
  files: new Set(files),
  curated: { specifiers: ['preact', 'preact/hooks'], failed: new Set(failed) }
})

const SITE = view(['index.html', 'src/main.jsx', 'src/util.js', 'src/ui/index.jsx', 'src/data.json', 'src/style.css', 'src/page.ts', 'README.md'])

const from = (specifier: string, importer: string | null = 'src/main.jsx', kind = 'import-statement'): Parameters<typeof resolveImport>[0] =>
  ({ specifier, importer, kind, namespace: importer === null ? null : 'site' })

describe('where a build looks for an import', () => {
  it('finds a relative file by its exact name, then with an extension, then as a folder\'s index', () => {
    expect(resolveImport(from('./util.js'), SITE)).toEqual({ kind: 'file', path: 'src/util.js' })
    expect(resolveImport(from('./util'), SITE)).toEqual({ kind: 'file', path: 'src/util.js' })
    expect(resolveImport(from('./ui'), SITE)).toEqual({ kind: 'file', path: 'src/ui/index.jsx' })
    expect(resolveImport(from('./page'), SITE)).toEqual({ kind: 'file', path: 'src/page.ts' })
    expect(resolveImport(from('./data.json'), SITE)).toEqual({ kind: 'file', path: 'src/data.json' })
  })

  it('reads a path against the folder of the file that imports it', () => {
    expect(resolveImport(from('../index.html', 'src/ui/index.jsx'), SITE).kind).toBe('refused')
    expect(resolveImport(from('../util', 'src/ui/index.jsx'), SITE)).toEqual({ kind: 'file', path: 'src/util.js' })
    expect(resolveImport(from('../../index.html', 'src/ui/index.jsx'), SITE)).toEqual({ kind: 'file', path: 'index.html' })
  })

  it('refuses a file that is not in the site, naming it', () => {
    const result = resolveImport(from('./missing'), SITE)
    expect(result.kind).toBe('refused')
    if (result.kind !== 'refused') return
    expect(result.problem.kind).toBe('import')
    expect(result.problem.words).toContain('./missing')
    expect(result.problem.words).toContain('src/main.jsx')
  })
})

describe('a path that leaves the site\'s folder', () => {
  it('is refused when .. climbs above the folder, however it is spelled', () => {
    for (const specifier of ['../../outside.js', '../../../x', './../../secret', './a/../../../x']) {
      const result = resolveImport(from(specifier, 'src/main.jsx'), SITE)
      expect(result.kind, specifier).toBe('refused')
      if (result.kind === 'refused') expect(result.problem.words, specifier).toContain('outside the site')
    }
  })

  it('is refused for a path that starts with /, and for a drive or a backslash', () => {
    for (const specifier of ['/etc/passwd', '/src/util.js', 'C:\\x\\y.js', '.\\src\\util.js', './src\\util.js']) {
      const result = resolveImport(from(specifier), SITE)
      expect(result.kind, specifier).toBe('refused')
    }
  })

  it('is refused when a name in it breaks the workspace\'s path rules', () => {
    const result = resolveImport(from('./a:b.js'), SITE)
    expect(result.kind).toBe('refused')
    if (result.kind === 'refused') expect(result.problem.words).toContain('<')
  })

  it('never lets a climb that comes back inside reach a file the path does not name', () => {
    expect(resolveImport(from('./ui/../util.js'), SITE)).toEqual({ kind: 'file', path: 'src/util.js' })
  })
})

describe('the packages of the set', () => {
  it('serves a name in the set, and a path of a package that is in it', () => {
    expect(resolveImport(from('preact'), SITE)).toEqual({ kind: 'curated', specifier: 'preact' })
    expect(resolveImport(from('preact/hooks'), SITE)).toEqual({ kind: 'curated', specifier: 'preact/hooks' })
  })

  it('serves a package of the set to another package of the set', () => {
    expect(resolveImport({ specifier: 'preact', importer: 'preact/hooks', kind: 'import-statement', namespace: 'curated' }, SITE)).toEqual({ kind: 'curated', specifier: 'preact' })
  })

  it('refuses a package outside the set in words that name it and say it is not in the set', () => {
    const result = resolveImport(from('left-pad'), SITE)
    expect(result.kind).toBe('refused')
    if (result.kind !== 'refused') return
    expect(result.problem.kind).toBe('import')
    expect(result.problem.words).toContain('"left-pad"')
    expect(result.problem.words).toContain('not in the set')
    expect(result.problem.words).toContain('preact, preact/hooks')
  })

  it('names a scoped package whole, and the package of a deep path, not the path', () => {
    const scoped = resolveImport(from('@scope/pkg/deep/file.js'), SITE)
    expect(scoped.kind === 'refused' && scoped.problem.words.includes('"@scope/pkg"')).toBe(true)
    const deep = resolveImport(from('lodash/fp/get'), SITE)
    expect(deep.kind === 'refused' && deep.problem.words.includes('"lodash"')).toBe(true)
  })

  it('refuses a path inside a package of the set that the set does not hold, and says what it holds of it', () => {
    const result = resolveImport(from('preact/compat'), SITE)
    expect(result.kind).toBe('refused')
    if (result.kind !== 'refused') return
    expect(result.problem.words).toContain('"preact/compat"')
    expect(result.problem.words).toContain('not in the set')
    expect(result.problem.words).toContain('preact/hooks')
  })

  it('refuses a package of the set whose file failed its check, and says it did', () => {
    const result = resolveImport(from('preact'), view(['src/main.jsx'], ['preact']))
    expect(result.kind).toBe('refused')
    if (result.kind !== 'refused') return
    expect(result.problem.kind).toBe('check')
    expect(result.problem.words).toContain('"preact"')
    expect(result.problem.words).toContain('failed its check')
  })

  it('does not let a name that only starts like a package of the set pass', () => {
    for (const specifier of ['preactx', 'preact-render-to-string', 'Preact', 'preact/']) expect(resolveImport(from(specifier), SITE).kind, specifier).toBe('refused')
  })
})

describe('an address, which a build has no network to fetch', () => {
  it('is refused for every scheme, in words that say the build has no network', () => {
    for (const specifier of ['https://cdn.example/lib.js', 'http://example.com/x.js', '//cdn.example/x.js', 'data:text/javascript,alert(1)', 'node:fs', 'file:///etc/passwd', 'blob:abc', 'ipfs://bafy/x.js']) {
      const result = resolveImport(from(specifier), SITE)
      expect(result.kind, specifier).toBe('refused')
      if (result.kind === 'refused') expect(result.problem.words, specifier).toContain('no network')
    }
  })

  it('is refused in a style sheet too, where a build would otherwise leave it in the output', () => {
    expect(resolveImport(from('https://fonts.example/f.css', 'src/style.css', 'import-rule'), SITE).kind).toBe('refused')
    expect(resolveImport(from('https://img.example/a.png', 'src/style.css', 'url-token'), SITE).kind).toBe('refused')
  })
})

describe('the entry', () => {
  it('is the file the site names, exactly', () => {
    expect(resolveImport({ specifier: 'src/main.jsx', importer: null, kind: 'entry-point', namespace: null }, SITE)).toEqual({ kind: 'file', path: 'src/main.jsx' })
  })

  it('is refused when it is not a file of the site, or is a path that leaves it', () => {
    for (const specifier of ['src/nope.jsx', '../x.js', '/src/main.jsx', 'preact']) {
      const result = resolveImport({ specifier, importer: null, kind: 'entry-point', namespace: null }, SITE)
      expect(result.kind, specifier).toBe('refused')
      if (result.kind === 'refused') expect(result.problem.words, specifier).toContain('site.json')
    }
  })
})

describe('a package of the set', () => {
  it('may import no file: only other packages of the set', () => {
    const result = resolveImport({ specifier: './x.js', importer: 'preact', kind: 'import-statement', namespace: 'curated' }, SITE)
    expect(result.kind).toBe('refused')
  })
})
