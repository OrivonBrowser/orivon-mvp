/**
 * Keeps the app-behaviour catalogue (`test/app-behaviours/catalogue.md`) and the specs that prove it
 * in step. Every entry names an e2e spec, that spec has a test titled `[app:<id>]` which CI runs, and no
 * spec names an id the catalogue lacks. With `--base <ref>` it also fails a pull request that changes
 * or removes an entry without a line under `### Changed for apps` in CHANGELOG.md.
 *
 * A row names a spec as a Markdown link, resolved from the catalogue's own directory. Two tables end the
 * catalogue: a line per capability kind the contract declares, and a line per official Standard code a module
 * in `src/standards/official/` defines. Each line names proven rows or says `not covered: <reason>`.
 *
 * Imports `node:*` only: a guard that depended on `src/` could be disabled by the change it catches.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { gitShow, isInvokedDirectly, mergeBaseOf, relativeToRoot } from '../lib/cli.mjs'

export const CATALOGUE = 'test/app-behaviours/catalogue.md'
export const CHANGELOG = 'CHANGELOG.md'
/** The contract that declares every capability kind. */
export const CONTRACT = 'src/contracts/manifest.ts'
export const COVERAGE_HEADING = '## Capability coverage'
export const CODE_COVERAGE_HEADING = '## Standard code coverage'
/** Where the official Standard modules live: one JSON file each, whose top-level `code` is the code a page asks for. */
export const OFFICIAL_DIR = 'src/standards/official'
export const CI_WORKFLOW = '.github/workflows/ci.yml'
/** The CI job that runs the specs gated on an ordinary build. */
export const ORDINARY_JOB = 'e2e-ordinary'
export const CHANGED_HEADING = '### Changed for apps'
/** The one gate a proving test may carry: it needs the ordinary build, and `ORDINARY_JOB` runs it. */
export const ORDINARY_GATE = '.skipIf(!ORDINARY_BUILD)'
/** The system the e2e job runs on. */
export const CI_PLATFORM = 'linux'
/** The other gate a proving test may carry, for a behaviour that exists on one system only: its row says `Holds on `linux` only`, and the proof still runs in the e2e job. */
export const PLATFORM_GATE = `.skipIf(process.platform !== '${CI_PLATFORM}')`

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/
const MARKER = /\[app:([^\]\s]*)\]/g
/** The guards' own tests are not scanned: they write marker-shaped text into scratch fixtures. */
const SCANNED_DIRS = ['test', 'src', 'scripts']
/** This guard and its own test hold markers as data, not as coverage. */
const SELF = new Set(['scripts/guards/app-behaviours.mjs', 'scripts/guards/tests/app-behaviours.test.ts'])
const SCANNED_EXT = /\.(ts|tsx|mjs|js)$/
const NOT_COVERED = /^not covered:\s*\S/
/** A row that holds on one system only says so in its behaviour: ``Holds on `linux` only``. */
const PLATFORM_ONLY = /\bHolds on `([a-z0-9]+)` only\b/
/** An e2e spec: `e2e-*.test.ts` in any folder under test/ except the served apps in test/apps/, or in a package's `e2e/` folder. */
const E2E_SPEC = /^(?:test\/(?!apps\/)|src\/packages\/[^/]+\/e2e\/)(?:[^/]+\/)*e2e-[^/]+\.test\.ts$/

/**
 * @typedef {{ id: string, behaviour: string, apps: string, ports: string, provenBy: string,
 *   specs: string[], covered: boolean, platform: string | null, line: number }} Entry
 */

/**
 * The entries of the catalogue: every table row whose first cell is a backticked id. Header and
 * separator rows start with anything else and are skipped.
 * @returns {{ entries: Entry[], problems: string[] }}
 */
export function parseCatalogue (text) {
  const entries = []
  const problems = []
  const seen = new Map()
  const cuts = [COVERAGE_HEADING, CODE_COVERAGE_HEADING].map((heading) => text.indexOf(heading)).filter((at) => at !== -1)
  const rowsText = cuts.length === 0 ? text : text.slice(0, Math.min(...cuts))
  rowsText.split('\n').forEach((raw, i) => {
    const line = i + 1
    const row = raw.trim()
    if (!row.startsWith('|')) return
    const cells = row.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
    const first = /^`([^`]*)`$/.exec(cells[0] ?? '')
    if (first === null) return
    const id = first[1]
    if (cells.length !== 5) {
      problems.push(`${CATALOGUE}:${line}: \`${id}\` has ${cells.length} columns, expected 5 (id, behaviour, apps, ports, proven by)`)
      return
    }
    if (!ID.test(id)) problems.push(`${CATALOGUE}:${line}: \`${id}\` is not a kebab-case id`)
    if (seen.has(id)) problems.push(`${CATALOGUE}:${line}: \`${id}\` is already an entry at line ${seen.get(id)}`)
    seen.set(id, line)
    const [, behaviour, apps, ports, provenBy] = cells
    if (behaviour === '') problems.push(`${CATALOGUE}:${line}: \`${id}\` states no behaviour`)
    const covered = !NOT_COVERED.test(provenBy)
    const specs = [...provenBy.matchAll(/\]\(([^)\s]+\.test\.ts)\)/g)].map((m) => posix.normalize(posix.join(posix.dirname(CATALOGUE), m[1])))
    if (covered && specs.length === 0) problems.push(`${CATALOGUE}:${line}: \`${id}\` names no spec and is not marked "not covered: <reason>"`)
    if (covered && !specs.some((spec) => E2E_SPEC.test(spec))) {
      problems.push(`${CATALOGUE}:${line}: \`${id}\` is proven by no e2e spec; a unit test never proves an app behaviour alone, since it cannot see a broken wiring`)
    }
    entries.push({ id, behaviour, apps, ports, provenBy, specs, covered, platform: PLATFORM_ONLY.exec(behaviour)?.[1] ?? null, line })
  })
  return { entries, problems }
}

/** Words after which a `/` starts a regular expression, not a division. */
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new', 'else', 'do', 'yield', 'await'])
/** Punctuation after which a `/` starts a regular expression. A `)`, `]` or `}` ends a value, so a `/` after one divides. */
const REGEX_AFTER_PUNCT = '(,=:[!&|?{};+-*%<>~^'

/**
 * Which characters of `source` are code: false inside a comment, a string, a template or a regular expression.
 * A quote or a backtick inside a regular expression (`/#([a-z]{16})"$/`) is not the start of a string, and a `${...}` expression
 * of a template is read as code, so a quote in it does not end the template.
 */
export function codeMask (source) {
  const mask = new Array(source.length).fill(true)
  const blank = (from, to) => { for (let k = from; k < to && k < mask.length; k++) mask[k] = false }

  /** The end (exclusive) of the template literal that opens at `at`. */
  const templateEnd = (at) => {
    let j = at + 1
    while (j < source.length && source[j] !== '`') {
      if (source[j] === '\\') j += 2
      else if (source[j] === '$' && source[j + 1] === '{') j = codeEnd(j + 2, true)
      else j++
    }
    return j + 1
  }

  /** The end (exclusive) of the regular expression that opens at `at`, or -1 when a `/` after `last` is a division, or the line ends first. */
  const regexEnd = (at, last) => {
    if (last !== '' && !REGEX_AFTER_PUNCT.includes(last) && !REGEX_AFTER_WORD.has(last)) return -1
    let j = at + 1
    let inClass = false
    while (j < source.length && source[j] !== '\n') {
      const c = source[j]
      if (c === '\\') j += 2
      else if (c === '[') { inClass = true; j++ } else if (c === ']') { inClass = false; j++ } else if (c === '/' && !inClass) {
        j++
        while (j < source.length && /[a-z]/.test(source[j])) j++
        return j
      } else j++
    }
    return -1
  }

  /** Scans code from `from`. In a template's `${`, it stops after the `}` that closes it. Returns where it stopped. */
  const codeEnd = (from, inExpression) => {
    let i = from
    let depth = 0
    let last = ''
    while (i < source.length) {
      const c = source[i]
      const next = source[i + 1]
      const regex = c === '/' && next !== '*' && next !== '/' ? regexEnd(i, last) : -1
      if (c === '/' && next === '*') {
        const end = source.indexOf('*/', i + 2)
        const to = end === -1 ? source.length : end + 2
        blank(i, to)
        i = to
      } else if (c === '/' && next === '/') {
        let to = i
        while (to < source.length && source[to] !== '\n') to++
        blank(i, to)
        i = to
      } else if (c === '`') {
        const to = templateEnd(i)
        blank(i, to)
        i = to
        last = '`'
      } else if (c === '\'' || c === '"') {
        let j = i + 1
        while (j < source.length && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1
        blank(i, j + 1)
        i = j + 1
        last = c
      } else if (regex !== -1) {
        blank(i, regex)
        i = regex
        last = '/'
      } else if (/[\w$]/.test(c)) {
        let to = i
        while (to < source.length && /[\w$]/.test(source[to])) to++
        last = source.slice(i, to)
        i = to
      } else {
        if (inExpression && c === '{') depth++
        if (inExpression && c === '}' && depth-- === 0) return i + 1
        if (!/\s/.test(c)) last = c
        i++
      }
    }
    return i
  }

  codeEnd(0, false)
  return mask
}

/**
 * Every `it(` / `test(` call in a spec whose title is a literal, with the modifier chain between the
 * name and the call (`.skipIf(!X)`, `.skip`, ...) and the line the title sits on. A call inside a comment or
 * a string is not a test. `dynamic` is set for a template title that interpolates, which no one can read
 * a fixed id from.
 * @returns {Array<{ title: string, modifiers: string, line: number, dynamic: boolean }>}
 */
export function findTests (source) {
  const found = []
  const mask = codeMask(source)
  const head = /\b(?:it|test)((?:\.\w+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?)*)\(\s*([\'"`])((?:(?!\2)[^\\]|\\.)*)\2/g
  for (const match of source.matchAll(head)) {
    if (!mask[match.index]) continue
    const titleAt = match.index + match[0].length - match[3].length - 1
    found.push({ title: match[3], modifiers: match[1], line: source.slice(0, titleAt).split('\n').length, dynamic: match[2] === '`' && match[3].includes('${') })
  }
  return found
}

/** A suite-level skip, todo or only turns off tests this guard cannot see one by one. */
export function findSuiteSwitches (source) {
  return [...source.matchAll(/\bdescribe\.(skip|todo|only|runIf|skipIf)\b/g)].map((m) => m[0])
}

/**
 * The capability kinds the contract declares: the `'x'` members of `export type CapabilityKind`, read as
 * text so the guard does not import the code it guards.
 */
export function capabilityKinds (manifestSource) {
  const start = manifestSource.indexOf('export type CapabilityKind')
  if (start === -1) return []
  const rest = manifestSource.slice(start + 'export type CapabilityKind'.length)
  const end = rest.search(/\n(?:export|declare|interface|type|const|function)\b|\n\}/)
  const body = (end === -1 ? rest : rest.slice(0, end)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  return [...body.matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2])
}

/**
 * The lines of one coverage table: a backticked key in the first cell, then the ids of the rows that prove it, or
 * `not covered: <reason>`. The table ends at the next `## ` heading.
 * @returns {Array<{ key: string, ids: string[], covered: boolean, line: number }>}
 */
function coverageLines (text, heading) {
  const lines = text.split('\n')
  const from = lines.findIndex((line) => line.trimEnd() === heading)
  if (from === -1) return []
  const out = []
  for (let i = from; i < lines.length && (i === from || !/^## /.test(lines[i])); i++) {
    const raw = lines[i].trim()
    const cells = raw.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim())
    const key = /^`([^`]+)`$/.exec(cells[0] ?? '')
    if (key === null || !raw.startsWith('|')) continue
    const proof = cells[1] ?? ''
    const covered = !NOT_COVERED.test(proof)
    out.push({ key: key[1], ids: covered ? [...proof.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]) : [], covered, line: i + 1 })
  }
  return out
}

/**
 * The lines of the catalogue's `## Capability coverage` table: a backticked kind, then the ids of the rows
 * that prove what an app can do with it, or `not covered: <reason>`.
 * @returns {Array<{ kind: string, ids: string[], covered: boolean, line: number }>}
 */
export function parseCoverage (text) {
  return coverageLines(text, COVERAGE_HEADING).map(({ key, ...rest }) => ({ kind: key, ...rest }))
}

/**
 * The lines of the catalogue's `## Standard code coverage` table: a backticked official code, then the ids of the
 * rows that prove a page can use it, or `not covered: <reason>`.
 * @returns {Array<{ code: string, ids: string[], covered: boolean, line: number }>}
 */
export function parseCodeCoverage (text) {
  return coverageLines(text, CODE_COVERAGE_HEADING).map(({ key, ...rest }) => ({ code: key, ...rest }))
}

/**
 * Every key has exactly one line, no line names a key that does not exist, and every id on a line is a proven row.
 * `words` gives the two messages that differ by table: `unknown(key)` for a line with no key behind it and
 * `missing(key)` for a key with no line.
 */
function checkTable ({ keys, lines, ids, heading, words }) {
  const problems = []
  const seen = new Map()
  for (const line of lines) {
    if (seen.has(line.key)) problems.push(`${CATALOGUE}:${line.line}: \`${line.key}\` has two lines under ${heading}`)
    seen.set(line.key, line)
    if (!keys.includes(line.key)) problems.push(`${CATALOGUE}:${line.line}: \`${line.key}\` ${words.unknown}`)
    if (line.covered && line.ids.length === 0) problems.push(`${CATALOGUE}:${line.line}: \`${line.key}\` names no row and is not marked "not covered: <reason>"`)
    for (const id of line.ids) if (!ids.has(id)) problems.push(`${CATALOGUE}:${line.line}: \`${line.key}\` names \`${id}\`, which is not a proven row of this page`)
  }
  for (const key of keys) if (!seen.has(key)) problems.push(words.missing(key))
  return problems
}

/** Every capability kind has a line, no line names a kind that does not exist, and every id on a line is a row. */
export function checkCoverage ({ kinds, coverage, ids }) {
  return checkTable({
    keys: kinds,
    lines: coverage.map(({ kind, ...rest }) => ({ key: kind, ...rest })),
    ids,
    heading: COVERAGE_HEADING,
    words: {
      unknown: `is not a capability kind in ${CONTRACT}`,
      missing: (kind) => `${CONTRACT} declares the capability \`${kind}\` and ${CATALOGUE} has no line for it under ${COVERAGE_HEADING}: add the rows an app can now count on, or "not covered: <reason>"`
    }
  })
}

/** Every official code has a line, no line names a code no module defines, and every id on a line is a row. */
export function checkCodeCoverage ({ codes, coverage, ids }) {
  return checkTable({
    keys: codes,
    lines: coverage.map(({ code, ...rest }) => ({ key: code, ...rest })),
    ids,
    heading: CODE_COVERAGE_HEADING,
    words: {
      unknown: `is not the code of a module in ${OFFICIAL_DIR}`,
      missing: (code) => `${OFFICIAL_DIR} holds a module for \`${code}\` and ${CATALOGUE} has no line for it under ${CODE_COVERAGE_HEADING}: add the rows that prove a page can use it, or "not covered: <reason>"`
    }
  })
}

/**
 * The code of every official module: the top-level `code` of each JSON file in `OFFICIAL_DIR`. Read from the files
 * themselves, so a module added later is covered with no edit here.
 * @returns {{ codes: string[], problems: string[] }}
 */
export function officialCodes (root) {
  let names
  try {
    names = readdirSync(join(root, OFFICIAL_DIR)).filter((name) => name.endsWith('.json')).sort()
  } catch (err) {
    return { codes: [], problems: [`could not read ${OFFICIAL_DIR}: ${err.code ?? err.message}`] }
  }
  const codes = []
  const problems = names.length === 0 ? [`${OFFICIAL_DIR} holds no module (*.json): this guard cannot check code coverage`] : []
  for (const name of names) {
    let code
    try {
      code = JSON.parse(readFileSync(join(root, OFFICIAL_DIR, name), 'utf8'))?.code
    } catch {
      problems.push(`${OFFICIAL_DIR}/${name}: not valid JSON`)
      continue
    }
    if (typeof code !== 'string' || code === '') problems.push(`${OFFICIAL_DIR}/${name}: has no "code" string at its top level`)
    else if (!codes.includes(code)) codes.push(code)
  }
  return { codes, problems }
}

/** Ids a title carries, in order. */
function markersOf (title) {
  return [...title.matchAll(MARKER)].map((m) => m[1])
}

/** The text of the `ORDINARY_JOB` job in a workflow with its comments removed, or '' when it has none. */
export function jobText (workflow, job = ORDINARY_JOB) {
  const lines = workflow.split('\n')
  const start = lines.findIndex((line) => line === `  ${job}:`)
  if (start === -1) return ''
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[\w-]+:/.test(lines[i])) { end = i; break }
  }
  return lines.slice(start, end).map((line) => line.replace(/(^|\s)#.*$/, '$1')).join('\n')
}

function walk (root, rel, out) {
  let names
  try { names = readdirSync(join(root, rel), { withFileTypes: true }) } catch { return }
  for (const entry of names) {
    if (entry.name === 'node_modules' || (entry.name === 'apps' && rel === 'test')) continue
    const child = `${rel}/${entry.name}`
    if (entry.isDirectory()) walk(root, child, out)
    else if (SCANNED_EXT.test(entry.name) && !SELF.has(child)) out.push(child)
  }
}

/**
 * @param {string} root Repository root.
 * @returns {{ ok: boolean, problems: string[], entries: Entry[] }}
 */
export function checkCatalogue (root) {
  let text
  try {
    text = readFileSync(join(root, CATALOGUE), 'utf8')
  } catch (err) {
    return { ok: false, problems: [`could not read ${CATALOGUE}: ${err.code ?? err.message}`], entries: [] }
  }
  const { entries, problems } = parseCatalogue(text)
  if (entries.length === 0) problems.push(`${CATALOGUE} holds no entry`)
  const known = new Set(entries.map((entry) => entry.id))
  let contract = null
  try { contract = readFileSync(join(root, CONTRACT), 'utf8') } catch (err) { problems.push(`could not read ${CONTRACT}: ${err.code ?? err.message}`) }
  if (contract !== null) {
    const kinds = capabilityKinds(contract)
    if (kinds.length === 0) problems.push(`${CONTRACT} declares no capability kind (no \`export type CapabilityKind\` union): this guard cannot check coverage`)
    const proven = new Set(entries.filter((entry) => entry.covered).map((entry) => entry.id))
    problems.push(...checkCoverage({ kinds, coverage: parseCoverage(text), ids: proven }))
  }
  const official = officialCodes(root)
  problems.push(...official.problems)
  if (official.codes.length > 0) {
    const proven = new Set(entries.filter((entry) => entry.covered).map((entry) => entry.id))
    problems.push(...checkCodeCoverage({ codes: official.codes, coverage: parseCodeCoverage(text), ids: proven }))
  }

  let workflow = ''
  try { workflow = readFileSync(join(root, CI_WORKFLOW), 'utf8') } catch { /* reported below, when a spec needs it */ }
  const ordinaryJob = jobText(workflow)

  const sources = new Map()
  const sourceOf = (spec) => {
    if (!sources.has(spec)) {
      try { sources.set(spec, readFileSync(join(root, spec), 'utf8')) } catch { sources.set(spec, null) }
    }
    return sources.get(spec)
  }

  for (const entry of entries) {
    if (!entry.covered) continue
    for (const spec of entry.specs) {
      const source = sourceOf(spec)
      if (source === null) {
        problems.push(`${CATALOGUE}:${entry.line}: \`${entry.id}\` names ${spec}, which does not exist`)
        continue
      }
      // A unit test listed beside the e2e spec is context for a reader, not proof, and carries no marker.
      if (!E2E_SPEC.test(spec)) continue
      for (const word of findSuiteSwitches(source)) {
        problems.push(`${spec}: ${word} switches off tests CI would otherwise run; \`${entry.id}\` cannot rest on it`)
      }
      const proving = findTests(source).filter((test) => markersOf(test.title).includes(entry.id))
      if (proving.length === 0) {
        problems.push(`${spec}: no test is titled with [app:${entry.id}]; ${CATALOGUE}:${entry.line} says this spec proves it`)
        continue
      }
      for (const test of proving) {
        if (test.dynamic) {
          problems.push(`${spec}:${test.line}: the test for \`${entry.id}\` has a title that interpolates; give the proving test a plain string title, so dropping it cannot go unseen`)
          continue
        }
        if (test.modifiers === '') continue
        if (test.modifiers === ORDINARY_GATE) {
          if (!ordinaryJob.includes(spec)) {
            problems.push(`${spec}:${test.line}: the test for \`${entry.id}\` needs an ordinary build, and ${CI_WORKFLOW} job ${ORDINARY_JOB} does not run ${spec}`)
          }
        } else if (test.modifiers === PLATFORM_GATE) {
          if (entry.platform !== CI_PLATFORM) {
            problems.push(`${spec}:${test.line}: the test for \`${entry.id}\` is gated to ${CI_PLATFORM}, and ${CATALOGUE}:${entry.line} does not say "Holds on \`${CI_PLATFORM}\` only" for the row`)
          }
        } else {
          problems.push(`${spec}:${test.line}: the test for \`${entry.id}\` carries the modifier ${test.modifiers}; a test CI skips or narrows proves nothing`)
        }
      }
    }
  }

  const files = []
  for (const dir of SCANNED_DIRS) walk(root, dir, files)
  for (const file of files) {
    let source
    try { source = readFileSync(join(root, file), 'utf8') } catch { continue }
    if (!source.includes('[app:')) continue
    source.split('\n').forEach((line, i) => {
      for (const marker of line.matchAll(MARKER)) {
        if (!known.has(marker[1])) problems.push(`${relativeToRoot(root, join(root, file))}:${i + 1}: [app:${marker[1]}] is not an entry in ${CATALOGUE}`)
      }
    })
  }

  return { ok: problems.length === 0, problems, entries }
}

/** The lines under `### Changed for apps` in the first (unreleased) release section of a changelog. */
export function changedSection (changelog) {
  const lines = changelog.split('\n')
  const releases = lines.map((line, i) => (/^## /.test(line) ? i : -1)).filter((i) => i !== -1)
  const end = releases.length > 1 ? releases[1] : lines.length
  const from = lines.findIndex((line, i) => i < end && line.trim() === CHANGED_HEADING)
  if (from === -1) return []
  const body = []
  for (let i = from + 1; i < end && !/^#{2,3} /.test(lines[i]); i++) body.push(lines[i])
  return body
}

/**
 * The entries a pull request changed or removed without a record: an id whose behaviour sentence differs
 * from the base, or that is gone, and that no line added under `### Changed for apps` names in backticks.
 * A row that was proven and is now `not covered` needs one too. A new entry, or a change to who relies on
 * it or to which spec proves it, needs none.
 * @returns {{ id: string, why: 'changed' | 'removed' | 'no longer proven' }[]}
 */
export function findUnrecordedChanges ({ baseCatalogue, headCatalogue, baseChangelog, headChangelog }) {
  const base = parseCatalogue(baseCatalogue).entries
  const head = new Map(parseCatalogue(headCatalogue).entries.map((entry) => [entry.id, entry]))
  const had = new Set(changedSection(baseChangelog).map((line) => line.trim()))
  const added = changedSection(headChangelog).filter((line) => line.trim() !== '' && !had.has(line.trim())).join('\n')
  const unrecorded = []
  for (const before of base) {
    const after = head.get(before.id)
    const why = after === undefined
      ? 'removed'
      : after.behaviour.replace(/\s+/g, ' ') !== before.behaviour.replace(/\s+/g, ' ')
        ? 'changed'
        : before.covered && !after.covered ? 'no longer proven' : null
    if (why !== null && !added.includes(`\`${before.id}\``)) unrecorded.push({ id: before.id, why })
  }
  return unrecorded
}

/**
 * Compares the working tree with the merge base of HEAD and `ref`.
 * @returns {{ ok: boolean, unrecorded: { id: string, why: string }[], skipped?: string }}
 */
export function checkAgainstBase (root, ref) {
  let base
  try {
    base = mergeBaseOf(ref, 'HEAD', { cwd: root })
  } catch {
    return { ok: false, unrecorded: [], skipped: `no merge base between HEAD and ${ref}; fetch the base branch with full history` }
  }
  const baseCatalogue = gitShow(base, CATALOGUE, { cwd: root })
  if (baseCatalogue === undefined) return { ok: true, unrecorded: [], skipped: `${CATALOGUE} does not exist at ${ref}: nothing to compare` }
  const headCatalogue = existsSync(join(root, CATALOGUE)) ? readFileSync(join(root, CATALOGUE), 'utf8') : ''
  const unrecorded = findUnrecordedChanges({
    baseCatalogue,
    headCatalogue,
    baseChangelog: gitShow(base, CHANGELOG, { cwd: root }) ?? '',
    headChangelog: readFileSync(join(root, CHANGELOG), 'utf8')
  })
  return { ok: unrecorded.length === 0, unrecorded }
}

if (isInvokedDirectly(import.meta.url)) {
  const root = process.cwd()
  const result = checkCatalogue(root)
  if (!result.ok) {
    console.error('\nApp-behaviour catalogue and specs disagree (test/app-behaviours/README.md):\n')
    for (const problem of result.problems) console.error(`  ${problem}`)
    console.error('')
    process.exit(1)
  }
  console.log(`${String(result.entries.length)} app behaviours; each is proven by a spec CI runs, or marked not covered.`)

  const at = process.argv.indexOf('--base')
  if (at !== -1) {
    const ref = process.argv[at + 1]
    if (ref === undefined) {
      console.error('--base needs a ref, for example --base origin/main')
      process.exit(1)
    }
    const diff = checkAgainstBase(root, ref)
    if (diff.skipped !== undefined && !diff.ok) {
      console.error(`\n${diff.skipped}\nTreating this as a failed scan, not a clean one.\n`)
      process.exit(1)
    }
    if (!diff.ok) {
      console.error(`\nA behaviour changed or was removed with no line under "${CHANGED_HEADING}" in ${CHANGELOG}:\n`)
      for (const { id, why } of diff.unrecorded) console.error(`  \`${id}\` (${why})`)
      console.error(`\nAdd, for each: - **\`<id>\`**: what changed. Apps that <do Y> must now <do Z>. Recheck: <ports>.\n`)
      process.exit(1)
    }
    console.log(diff.skipped ?? `No behaviour changed since ${ref} without a record.`)
  }
}
