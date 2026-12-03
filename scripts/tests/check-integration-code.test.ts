// The ratchet's own tests. It freezes how often core names a service and locks in every move that lowers it, so each
// way the count can go wrong (a new file, a grown one, a fallen one, a skipped place that is not skipped) gets a test
// of its own. The tests plant made-up terms; the tokenizer examples are the words the real list is made of.
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  acceptFiles, checkIntegrationCode, formatBaseline, initBaseline, isScanned, loadBaseline, loadTerms, runCli, termHits, tokenize,
  updateBaseline
} from '../check-integration-code.mjs'

const TERMS = ['zorblax', 'quuxnet']
type Baseline = { folders: string[], files: Record<string, number> }
const NONE: Baseline = { folders: [], files: {} }

/** A git repo whose tracked files are exactly those given. */
const repo = (files: Record<string, string | Buffer>): string => {
  const root = mkdtempSync(join(tmpdir(), 'orivon-integration-code-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  for (const [name, body] of Object.entries(files)) {
    const full = join(root, name)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, body)
  }
  execFileSync('git', ['add', '-A'], { cwd: root })
  return root
}

const check = (files: Record<string, string | Buffer>, baseline: Baseline = NONE) => checkIntegrationCode(repo(files), { terms: TERMS, baseline })
const found = (files: Record<string, string | Buffer>, baseline: Baseline = NONE) => check(files, baseline).findings.map((f) => `${f.kind} ${f.file} ${f.count}/${f.baseline}`)

describe('the tokenizer', () => {
  it.each([
    ['ensName', ['ens', 'name']],
    ['IPFSNode', ['ipfs', 'node']],
    ['IPFS_0_2', ['ipfs', '0', '2']],
    ['ENSv2', ['ens', 'v', '2']],
    ['ipfs://abc.bzz/x-y', ['ipfs', 'abc', 'bzz', 'x', 'y']],
    ['getIPFSNodeV2', ['get', 'ipfs', 'node', 'v', '2']],
    ['web3Ens', ['web', '3', 'ens']],
    ['  ', []]
  ])('splits %s', (line, tokens) => {
    expect(tokenize(line)).toEqual(tokens)
  })

  it('counts a whole token only: a word that contains a term is not the term', () => {
    expect(termHits('const dialog = tokens.ensure(blog)', ['og', 'ens'])).toEqual([])
    expect(termHits('const og = ensName', ['og', 'ens']).map((hit) => hit.term)).toEqual(['og', 'ens'])
  })

  it('counts a term in a comment and every one on a line, with the line and its text cut to 160 characters', () => {
    const long = `// ${TERMS[0]} ${TERMS[1]} ${'x'.repeat(200)}`
    const hits = termHits(`ok\n${long}\n`, TERMS)
    expect(hits.map((hit) => [hit.line, hit.term])).toEqual([[2, 'zorblax'], [2, 'quuxnet']])
    expect(hits[0]?.text).toHaveLength(160)
  })
})

describe('what it refuses', () => {
  it('fails a new file that names a term, listing each line', () => {
    const result = check({ 'src/main/a.ts': `const ok = 1\nconst a = zorblax(quuxnet)\n// zorblax\n` })
    expect(result.ok).toBe(false)
    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]).toMatchObject({ file: 'src/main/a.ts', kind: 'new', count: 3, baseline: 0 })
    expect(result.findings[0]?.hits.map((hit) => `${hit.line} ${hit.term}`)).toEqual(['2 zorblax', '2 quuxnet', '3 zorblax'])
    expect(result.findings[0]?.hits[0]?.text).toBe('const a = zorblax(quuxnet)')
  })

  it('fails a file over its baseline, listing every line that holds a term', () => {
    const result = check({ 'src/main/a.ts': 'zorblax\n\nzorblax\nzorblax\n' }, { folders: [], files: { 'src/main/a.ts': 2 } })
    expect(result.ok).toBe(false)
    expect(result.findings).toMatchObject([{ file: 'src/main/a.ts', kind: 'grown', count: 3, baseline: 2 }])
    expect(result.findings[0]?.hits.map((hit) => hit.line)).toEqual([1, 3, 4])
  })

  it('fails a file under its baseline as stale, and a file at zero or gone from the scan the same way', () => {
    expect(found({ 'src/a.ts': 'zorblax\n' }, { folders: [], files: { 'src/a.ts': 3 } })).toEqual(['fell src/a.ts 1/3'])
    expect(found({ 'src/a.ts': 'const a = 1\n' }, { folders: [], files: { 'src/a.ts': 3 } })).toEqual(['fell src/a.ts 0/3'])
    expect(found({ 'src/b.ts': 'const a = 1\n' }, { folders: [], files: { 'src/a.ts': 3 } })).toEqual(['gone src/a.ts 0/3'])
  })

  it('fails a baseline file that moved into a place the guard skips', () => {
    expect(found({ 'src/packages/x/a.ts': 'zorblax\n' }, { folders: [], files: { 'src/a.ts': 1 } })).toEqual(['gone src/a.ts 0/1'])
  })

  it('fails a listed folder that no longer holds a tracked file', () => {
    const result = check({ 'src/a.ts': 'const a = 1\n' }, { folders: ['src/gone'], files: {} })
    expect(result.ok).toBe(false)
    expect(result.missingFolders).toEqual(['src/gone'])
  })

  it('reports findings in file order, and passes at the baseline exactly', () => {
    expect(found({ 'src/b.ts': 'zorblax\n', 'src/a.ts': 'quuxnet\n' })).toEqual(['new src/a.ts 1/0', 'new src/b.ts 1/0'])
    expect(check({ 'src/a.ts': 'zorblax\nquuxnet\n' }, { folders: [], files: { 'src/a.ts': 2 } }).ok).toBe(true)
  })

  it('fails, as a failed scan and not a clean one, outside a git working tree', () => {
    const result = checkIntegrationCode(mkdtempSync(join(tmpdir(), 'orivon-integration-code-none-')), { terms: TERMS, baseline: NONE })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('could not list git-tracked files')
  })

  it('fails a tracked file it cannot read', () => {
    const root = repo({ 'src/a.ts': 'zorblax\n' })
    rmSync(join(root, 'src/a.ts'))
    const result = checkIntegrationCode(root, { terms: TERMS, baseline: NONE })
    expect(result.ok).toBe(false)
    expect(result.unreadable.map((entry) => entry.file)).toEqual(['src/a.ts'])
  })
})

describe('what it skips', () => {
  it('skips a listed folder, by whole-segment prefix only', () => {
    const files = { 'src/svc/a.ts': 'zorblax\n', 'src/svc-extra/b.ts': 'zorblax\n', 'src/svc/deep/c.ts': 'zorblax\n' }
    expect(found(files, { folders: ['src/svc'], files: {} })).toEqual(['new src/svc-extra/b.ts 1/0'])
  })

  it('skips src/packages/, test files, a tests folder, anything outside src/ and other extensions', () => {
    expect(found({
      'src/packages/ipfs/main/a.ts': 'zorblax\n',
      'src/main/a.test.ts': 'zorblax\n',
      'src/main/tests/helpers.ts': 'zorblax\n',
      'src/main/deep/tests/fixtures/a.mjs': 'zorblax\n',
      'test/a.ts': 'zorblax\n',
      'scripts/a.mjs': 'zorblax\n',
      'src/main/README.md': 'zorblax\n',
      'src/main/data.json': 'zorblax\n'
    })).toEqual([])
  })

  it.each(['a.ts', 'a.mts', 'a.mjs', 'a.js', 'a.html', 'a.css'])('scans %s', (name) => {
    expect(found({ [`src/main/${name}`]: 'zorblax\n' })).toEqual([`new src/main/${name} 1/0`])
  })

  it('skips a binary file, whose bytes may spell a term by chance', () => {
    expect(found({ 'src/a.js': Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from('zorblax')]) })).toEqual([])
  })

  it('says which paths are counted', () => {
    expect(isScanned('src/main/a.ts', [])).toBe(true)
    expect(isScanned('src/main/a.ts', ['src/main'])).toBe(false)
    expect(isScanned('src/packages/a.ts', [])).toBe(false)
  })
})

describe('--update', () => {
  const files = { 'src/a.ts': 'zorblax\n'.repeat(3), 'src/b.ts': 'zorblax\n', 'src/c.ts': 'const c = 1\n', 'src/d.ts': 'zorblax\nzorblax\n', 'src/new.ts': 'zorblax\n' }
  const baseline = { folders: ['src/gone', 'src/d'], files: { 'src/a.ts': 5, 'src/b.ts': 1, 'src/c.ts': 2, 'src/missing.ts': 4, 'src/d.ts': 1 } }

  it('lowers a count, drops a file at zero or gone and a folder that no longer exists, and never raises or adds one', () => {
    const next = updateBaseline(repo({ ...files, 'src/d/inner.ts': 'const d = 1\n' }), { terms: TERMS, baseline })
    expect(next).toEqual({ folders: ['src/d'], files: { 'src/a.ts': 3, 'src/b.ts': 1, 'src/d.ts': 1 } })
  })

  it('never raises a count the tree holds above its baseline', () => {
    const next = updateBaseline(repo({ 'src/a.ts': 'zorblax\n'.repeat(9) }), { terms: TERMS, baseline: { folders: [], files: { 'src/a.ts': 2 } } })
    expect(next.files).toEqual({ 'src/a.ts': 2 })
  })

  it('refuses to write from a partial scan', () => {
    expect(() => updateBaseline(mkdtempSync(join(tmpdir(), 'orivon-integration-code-none-')), { terms: TERMS, baseline })).toThrow('could not list git-tracked files')
  })
})

describe('--accept', () => {
  const files = { 'src/a.ts': 'zorblax\n'.repeat(3), 'src/b.ts': 'zorblax\n'.repeat(3), 'src/c.ts': 'const c = 1\n' }
  const baseline = { folders: [], files: { 'src/a.ts': 1, 'src/b.ts': 1, 'src/c.ts': 2 } }

  it('sets the named files to their current count and no other', () => {
    expect(acceptFiles(repo(files), ['src/a.ts'], { terms: TERMS, baseline }).files).toEqual({ 'src/a.ts': 3, 'src/b.ts': 1, 'src/c.ts': 2 })
  })

  it('takes a file that was not listed, and removes one that now holds nothing', () => {
    const next = acceptFiles(repo(files), ['src/b.ts', 'src/c.ts'], { terms: TERMS, baseline: { folders: [], files: { 'src/c.ts': 2 } } })
    expect(next.files).toEqual({ 'src/b.ts': 3 })
  })

  it('lists a folder as one service and drops the files under it', () => {
    const root = repo({ ...files, 'src/svc/a.ts': 'zorblax\n' })
    const next = acceptFiles(root, [], { terms: TERMS, baseline: { folders: [], files: { ...baseline.files, 'src/svc/a.ts': 1 } }, folders: ['src/svc/'] })
    expect(next).toEqual({ folders: ['src/svc'], files: baseline.files })
    expect(() => acceptFiles(root, [], { terms: TERMS, baseline, folders: ['src/none'] })).toThrow('no tracked file under src/none')
  })

  it('refuses a path the guard does not scan', () => {
    const root = repo({ ...files, 'src/packages/p/a.ts': 'zorblax\n', 'src/svc/a.ts': 'zorblax\n' })
    for (const path of ['src/packages/p/a.ts', 'src/svc/a.ts', 'src/nope.ts', 'docs/a.md']) {
      expect(() => acceptFiles(root, [path], { terms: TERMS, baseline: { folders: ['src/svc'], files: {} } }), path).toThrow('is not a file this guard scans')
    }
  })
})

describe('the baseline', () => {
  it('is written sorted, two-space indented and ending in one newline', () => {
    expect(formatBaseline({ folders: ['src/b', 'src/a'], files: { 'src/z.ts': 2, 'src/a.ts': 1 } })).toBe(
      '{\n  "folders": [\n    "src/a",\n    "src/b"\n  ],\n  "files": {\n    "src/a.ts": 1,\n    "src/z.ts": 2\n  }\n}\n'
    )
  })

  it('starts from the tree, listing the folders that exist and naming the ones that do not', () => {
    const { baseline, leftOut } = initBaseline(repo({ 'src/svc/a.ts': 'zorblax\n', 'src/b.ts': 'zorblax\nquuxnet\n', 'src/c.ts': 'const c = 1\n' }), { terms: TERMS, folders: ['src/svc/', 'src/none'] })
    expect(baseline).toEqual({ folders: ['src/svc'], files: { 'src/b.ts': 2 } })
    expect(leftOut).toEqual(['src/none'])
  })

  it('is read from the data files: lower-case words and positive counts', () => {
    expect(loadTerms().length).toBeGreaterThan(0)
    for (const term of loadTerms()) expect(term).toMatch(/^[a-z]+$/)
    const { folders, files } = loadBaseline()
    for (const folder of folders) expect(folder).not.toMatch(/\/$/)
    for (const count of Object.values(files)) expect(count).toBeGreaterThan(0)
  })

  it('refuses data files that are not a list of words or a baseline', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-integration-code-data-'))
    for (const [name, body] of [['empty.json', '{ "terms": [] }'], ['upper.json', '{ "terms": ["Abc"] }'], ['digit.json', '{ "terms": ["web3"] }'], ['none.json', '{}']] as const) {
      writeFileSync(join(dir, name), body)
      expect(() => loadTerms(join(dir, name)), name).toThrow('non-empty list of lower-case words')
    }
    for (const [name, body] of [['zero.json', '{ "folders": [], "files": { "a": 0 } }'], ['list.json', '{ "folders": {}, "files": {} }'], ['nofiles.json', '{ "folders": [] }']] as const) {
      writeFileSync(join(dir, name), body)
      expect(() => loadBaseline(join(dir, name)), name).toThrow('must be { "folders"')
    }
  })
})

describe('the command line', () => {
  const setup = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-integration-code-cli-'))
    const termsPath = join(dir, 'terms.json')
    const baselinePath = join(dir, 'baseline.json')
    writeFileSync(termsPath, JSON.stringify({ terms: TERMS }))
    return { root: repo(files), termsPath, baselinePath }
  }

  it('--init writes the baseline once, with the folders given, and refuses to run over one', () => {
    const options = setup({ 'src/svc/a.ts': 'zorblax\n', 'src/b.ts': 'zorblax\n' })
    const first = runCli(['--init', '--folder', 'src/svc', 'src/none'], options)
    expect(first.code).toBe(0)
    expect(first.out).toContain('1 files, 1 folders')
    expect(first.out).toContain('src/none')
    expect(JSON.parse(readFileSync(options.baselinePath, 'utf8'))).toEqual({ folders: ['src/svc'], files: { 'src/b.ts': 1 } })
    const second = runCli(['--init'], options)
    expect(second.code).toBe(1)
    expect(second.err).toContain('--update')
  })

  it('checks, fails with the way out, and takes --accept then --update', () => {
    const options = setup({ 'src/a.ts': 'zorblax\n' })
    expect(runCli(['--init'], options).code).toBe(0)
    expect(runCli([], options)).toMatchObject({ code: 0, err: '' })

    writeFileSync(join(options.root, 'src/a.ts'), 'zorblax\nzorblax\n// quuxnet\n')
    const grown = runCli([], options)
    expect(grown.code).toBe(1)
    expect(grown.err).toContain('src/a.ts  3 (baseline 1)')
    expect(grown.err).toContain('src/a.ts:3 [quuxnet] // quuxnet')
    expect(grown.err).toContain('--accept <path>')

    expect(runCli(['--accept', 'src/a.ts'], options).code).toBe(0)
    expect(runCli([], options).code).toBe(0)

    writeFileSync(join(options.root, 'src/a.ts'), 'zorblax\n')
    const fell = runCli([], options)
    expect(fell.code).toBe(1)
    expect(fell.err).toContain('src/a.ts  1 (baseline 3)')
    expect(fell.err).toContain('--update')

    expect(runCli(['--update'], options).code).toBe(0)
    expect(runCli([], options).code).toBe(0)
    expect(JSON.parse(readFileSync(options.baselinePath, 'utf8')).files).toEqual({ 'src/a.ts': 1 })
  })

  it('reports a missing folder and a new file apart', () => {
    const options = setup({ 'src/a.ts': 'const a = 1\n' })
    writeFileSync(options.baselinePath, JSON.stringify({ folders: ['src/gone'], files: {} }))
    const result = runCli([], options)
    expect(result.code).toBe(1)
    expect(result.err).toContain('src/gone/  listed, no tracked file under it')
  })

  it('names a baseline that is not there, and an argument it does not know', () => {
    const options = setup({ 'src/a.ts': 'const a = 1\n' })
    expect(existsSync(options.baselinePath)).toBe(false)
    expect(runCli([], options).code).toBe(1)
    expect(runCli(['--accept'], options)).toMatchObject({ code: 2, err: '--accept needs at least one path or --folder\n' })
    expect(runCli(['--nope'], options).code).toBe(2)
    expect(runCli(['--update', '--init'], options).code).toBe(2)
    expect(runCli(['--update', '--folder', 'src/a'], options).code).toBe(2)
  })
})
