// The guard's own tests. It exists to keep every rule about one top-level domain out of the core, so each way a rule
// would come back (an identifier, a comment, a test fixture, a README line, another case) gets a test of its own. The
// tests plant a made-up label and never name a real one: the list under test is the guard's argument.
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALLOWED_FILES, checkNoDomainRules, loadLabels } from '../no-domain-rules.mjs'

const LABEL = 'zorblax'
const LABELS = [LABEL, 'quuxnet']

/** A git repo whose tracked files are exactly those given. */
const repo = (files: Record<string, string | Buffer>): string => {
  const root = mkdtempSync(join(tmpdir(), 'orivon-domain-rules-'))
  execFileSync('git', ['init', '-q'], { cwd: root })
  for (const [name, body] of Object.entries(files)) {
    const full = join(root, name)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, body)
  }
  execFileSync('git', ['add', '-A'], { cwd: root })
  return root
}

const offenders = (files: Record<string, string | Buffer>, labels = LABELS) => checkNoDomainRules(repo(files), { labels }).offenders.map((o) => `${o.file}:${o.line}`)

describe('what it refuses', () => {
  it('fails a label in a source file, with the place, the label and the line', () => {
    const result = checkNoDomainRules(repo({ 'src/main/a.ts': `const ok = 1\nexport const isHidden = (host: string) => host.endsWith('.${LABEL}')\n` }), { labels: LABELS })
    expect(result.ok).toBe(false)
    expect(result.offenders).toEqual([{ file: 'src/main/a.ts', line: 2, label: LABEL, text: `export const isHidden = (host: string) => host.endsWith('.${LABEL}')` }])
  })

  it.each([
    ['upper case', `const HOST = 'a.${LABEL.toUpperCase()}'`],
    ['an identifier', `function is${LABEL[0]?.toUpperCase() ?? ''}${LABEL.slice(1)}Host () {}`],
    ['a comment', `// a name under .${LABEL} is refused`],
    ['a test fixture', `expect(rule('abc.${LABEL}')).toBe(true)`],
    ['a second label of the list', 'const t = \'x.quuxnet\'']
  ])('catches %s', (_name, line) => {
    expect(offenders({ 'src/a/b.ts': `${line}\n` })).toEqual(['src/a/b.ts:1'])
  })

  it.each([
    ['a README', 'src/main/route/README.md', `A route that is not ${LABEL} refuses it.\n`],
    ['a data file', 'src/renderer/data.json', `{ "keywords": ["${LABEL}"] }\n`],
    ['a spec', 'test/qa/e2e-a.test.ts', `const NAME = '${LABEL} relay'\n`]
  ])('catches it in %s', (_name, file, body) => {
    expect(offenders({ [file]: body })).toEqual([`${file}:1`])
  })

  it('reports every offender in file and line order', () => {
    expect(offenders({ 'src/b.ts': `${LABEL}\n\n${LABEL}\n`, 'src/a.ts': `${LABEL}\n`, 'test/c.ts': `${LABEL}\n` })).toEqual(['src/a.ts:1', 'src/b.ts:1', 'src/b.ts:3', 'test/c.ts:1'])
  })

  it('fails, as a failed scan and not a clean one, outside a git working tree', () => {
    const result = checkNoDomainRules(mkdtempSync(join(tmpdir(), 'orivon-domain-rules-none-')), { labels: LABELS })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('could not list git-tracked files')
  })
})

describe('what it allows', () => {
  it('passes a tree with no label', () => {
    expect(checkNoDomainRules(repo({ 'src/a.ts': 'export const a = 1\n', 'test/b.ts': 'const b = \'.tunnelled\'\n' }), { labels: LABELS }).ok).toBe(true)
  })

  it('passes a label outside src/ and test/', () => {
    expect(offenders({ 'docs/a.md': `${LABEL}\n`, 'scripts/data/x.json': `["${LABEL}"]\n`, 'CHANGELOG.md': `${LABEL}\n` })).toEqual([])
  })

  it('passes the allowlisted file, and only that file', () => {
    const [allowed] = [...ALLOWED_FILES.keys()]
    expect(allowed).toBe('src/protocols/resolution/contenthash.ts')
    expect(offenders({ [allowed ?? '']: `[0x01, '${LABEL}']\n` })).toEqual([])
    expect(offenders({ 'src/protocols/ens/other.ts': `[0x01, '${LABEL}']\n` })).toEqual(['src/protocols/ens/other.ts:1'])
  })

  it('allows the names of the codes no record type reads, in their one file and nowhere beside it', () => {
    expect([...ALLOWED_FILES.keys()]).toEqual(['src/protocols/resolution/contenthash.ts', 'src/standards/record-types/unread-codes.json'])
    expect(offenders({ 'src/standards/record-types/unread-codes.json': `{ "codes": [{ "code": 1, "name": "${LABEL}" }] }\n` })).toEqual([])
    expect(offenders({ 'src/standards/record-types/other.json': `{ "name": "${LABEL}" }\n` })).toEqual(['src/standards/record-types/other.json:1'])
  })

  it('skips a binary file, whose bytes may spell a label by chance', () => {
    expect(offenders({ 'src/a.wasm': Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(LABEL)]) })).toEqual([])
  })
})

describe('the list', () => {
  it('is read from the data file: non-empty lower-case labels', () => {
    const labels = loadLabels()
    expect(labels.length).toBeGreaterThan(0)
    for (const label of labels) expect(label).toMatch(/^[a-z0-9-]+$/)
  })

  it('refuses a data file that is not a list of labels', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-domain-rules-data-'))
    for (const [name, body] of [['empty.json', '{ "labels": [] }'], ['upper.json', '{ "labels": ["Abc"] }'], ['none.json', '{}']] as const) {
      writeFileSync(join(dir, name), body)
      expect(() => loadLabels(join(dir, name)), name).toThrow('non-empty list of lowercase labels')
    }
  })
})
