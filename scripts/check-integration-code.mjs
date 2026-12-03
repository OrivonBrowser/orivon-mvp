/**
 * Keeps service code from landing in core: CLAUDE.md Rule 25 says all integrations code lives outside the core, and
 * in this build most built-in services are still core code that moves into src/packages/ one package at a time. This
 * ratchet freezes what is there: a core file may name a service no more often than its baseline says, and a move that
 * lowers a count must lock the lower number in, so the service cannot slip back in after it left.
 *
 * A service is a TERM (scripts/check-integration-code.terms.json: lower-case words, so the data names the services and
 * this code does not). Each line is split on non-alphanumerics, then at camelCase and letter/digit boundaries
 * (`ensName` is ens, name; `IPFS_0_2` is ipfs, 0, 2; `ENSv2` is ens, v, 2), so `dialog` is not `og` and `tokens` is
 * not `ens`. A file's count is its number of term tokens, comments included.
 *
 * scripts/check-integration-code.baseline.json holds `folders` (whole folders that are one service and move as a
 * whole: skipped) and `files` (path to count). Fails when a scanned file is not listed, is over its count, or is under
 * it (stale: a move removed code), or when a listed folder or file is gone.
 *   --init [--folder <dir>...]  write the baseline from the tree; refused when one exists
 *   --update                    lower counts, drop files at zero and folders that are gone; never raises a count
 *   --accept <path>... [--folder <dir>...]
 *                               set those files to their current count, or list a folder as one service, for a change
 *                               that must add a name to code still waiting for its move (a sync of public main does
 *                               this): say why in the commit
 *
 * SCOPE: git-tracked .ts .mts .mjs .js .html .css files under src/, except src/packages/, test files (*.test.ts and
 * any `tests` folder) and the listed folders. Regex over lines, not an AST (scripts/README.md limits a guard to
 * `node:*` builtins). A file with a NUL byte is binary and skipped.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInvokedDirectly, trackedFiles } from './cli.mjs'

const TERMS_FILE = new URL('./check-integration-code.terms.json', import.meta.url)
const BASELINE_FILE = new URL('./check-integration-code.baseline.json', import.meta.url)

const SCANNED_FILE = /^src\/.*\.(?:ts|mts|mjs|js|html|css)$/
const TEST_FILE = /\.test\.ts$/
const PACKAGES_ROOT = 'src/packages/'

const named = (path) => path instanceof URL ? fileURLToPath(path) : String(path)

/**
 * The terms no core file may add a mention of.
 * @param {string | URL} [path] The data file, by default the one beside this script.
 * @returns {string[]}
 */
export function loadTerms (path = TERMS_FILE) {
  const terms = JSON.parse(readFileSync(path, 'utf8')).terms
  if (!Array.isArray(terms) || terms.length === 0 || terms.some((term) => typeof term !== 'string' || !/^[a-z]+$/.test(term))) {
    throw new Error(`${named(path)}: "terms" must be a non-empty list of lower-case words (letters only: a token never mixes letters and digits)`)
  }
  return terms
}

/**
 * @param {string | URL} [path]
 * @returns {{ folders: string[], files: Record<string, number> }}
 */
export function loadBaseline (path = BASELINE_FILE) {
  const { folders, files } = JSON.parse(readFileSync(path, 'utf8'))
  const filesOk = typeof files === 'object' && files !== null && !Array.isArray(files) &&
    Object.values(files).every((count) => Number.isInteger(count) && count > 0)
  if (!Array.isArray(folders) || folders.some((folder) => typeof folder !== 'string') || !filesOk) {
    throw new Error(`${named(path)}: must be { "folders": [paths], "files": { "<path>": <count above zero> } }`)
  }
  return { folders: folders.map((folder) => folder.replace(/\/+$/, '')), files }
}

/** The baseline as it is written: sorted, two-space indented, one trailing newline. */
export function formatBaseline ({ folders, files }) {
  const sorted = Object.fromEntries(Object.keys(files).sort().map((file) => [file, files[file]]))
  return `${JSON.stringify({ folders: [...folders].sort(), files: sorted }, null, 2)}\n`
}

/**
 * The lower-case words of a line: split on non-alphanumerics, then at camelCase and letter/digit boundaries.
 * A run of capitals gives its last capital to a following lower-case word (`IPFSNode` is ipfs, node), except a
 * lone lower-case letter before a digit, which is a version mark (`ENSv2` is ens, v, 2).
 * @param {string} line
 * @returns {string[]}
 */
export function tokenize (line) {
  const tokens = []
  for (const word of line.split(/[^A-Za-z0-9]+/)) {
    const parts = word
      .replace(/([A-Z]{2,})([a-z])(?=\d)/g, '$1 $2')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([A-Za-z])(\d)/g, '$1 $2')
      .replace(/(\d)([A-Za-z])/g, '$1 $2')
    for (const part of parts.split(' ')) if (part !== '') tokens.push(part.toLowerCase())
  }
  return tokens
}

/**
 * Every term token of `text`, in order, with its line and the line's text (cut to 160 characters).
 * @param {string} text
 * @param {Iterable<string>} terms
 * @returns {Array<{ line: number, term: string, text: string }>}
 */
export function termHits (text, terms) {
  const wanted = terms instanceof Set ? terms : new Set(terms)
  // A term token is a substring of its lower-cased line, so a line with none of them needs no tokenizing.
  const quick = new RegExp([...wanted].map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'))
  const hits = []
  text.split('\n').forEach((line, index) => {
    if (!quick.test(line.toLowerCase())) return
    const shown = line.trim().slice(0, 160)
    for (const token of tokenize(line)) if (wanted.has(token)) hits.push({ line: index + 1, term: token, text: shown })
  })
  return hits
}

/** Whether core code in `file` is counted: in scope, and in no skipped folder. */
export function isScanned (file, folders) {
  if (!SCANNED_FILE.test(file) || file.startsWith(PACKAGES_ROOT) || TEST_FILE.test(file)) return false
  if (file.split('/').includes('tests')) return false
  return !folders.some((folder) => file.startsWith(`${folder}/`))
}

/**
 * @param {string} root
 * @param {{ terms: string[], folders: string[] }} options
 * @returns {{ tracked: string[], scanned: Set<string>, hits: Map<string, ReturnType<typeof termHits>>,
 *   unreadable: Array<{ file: string, error: string }>, error?: string }}
 */
export function scanCore (root, { terms, folders }) {
  const scan = { tracked: [], scanned: new Set(), hits: new Map(), unreadable: [] }
  try {
    scan.tracked = trackedFiles(root)
  } catch (err) {
    return { ...scan, error: `could not list git-tracked files under ${root}: ${err.message}` }
  }
  const wanted = new Set(terms)
  for (const file of scan.tracked) {
    if (!isScanned(file, folders)) continue
    let text
    try {
      text = readFileSync(join(root, file), 'utf8')
    } catch (err) {
      // Tracked and unreadable: its contents are unknown, not clean.
      scan.unreadable.push({ file, error: err.code ?? String(err) })
      continue
    }
    if (text.includes('\0')) continue
    scan.scanned.add(file)
    const hits = termHits(text, wanted)
    if (hits.length > 0) scan.hits.set(file, hits)
  }
  scan.unreadable.sort((a, b) => a.file.localeCompare(b.file))
  return scan
}

/**
 * @param {string} root Directory to check, typically the repo root.
 * @param {{ terms?: string[], baseline?: { folders: string[], files: Record<string, number> } }} [options]
 * @returns {{ ok: boolean, findings: Array<{ file: string, kind: 'new' | 'grown' | 'fell' | 'gone', count: number,
 *   baseline: number, hits: Array<{ line: number, term: string, text: string }> }>, missingFolders: string[],
 *   unreadable: Array<{ file: string, error: string }>, error?: string }}
 */
export function checkIntegrationCode (root, { terms = loadTerms(), baseline = loadBaseline() } = {}) {
  const scan = scanCore(root, { terms, folders: baseline.folders })
  const findings = []
  const listed = new Map(Object.entries(baseline.files))
  for (const [file, hits] of scan.hits) {
    const base = listed.get(file) ?? 0
    if (hits.length > base) findings.push({ file, kind: base === 0 ? 'new' : 'grown', count: hits.length, baseline: base, hits })
    else if (hits.length < base) findings.push({ file, kind: 'fell', count: hits.length, baseline: base, hits: [] })
  }
  if (scan.error === undefined) {
    for (const [file, base] of listed) {
      if (!scan.hits.has(file) && !scan.unreadable.some((entry) => entry.file === file)) {
        findings.push({ file, kind: scan.scanned.has(file) ? 'fell' : 'gone', count: 0, baseline: base, hits: [] })
      }
    }
  }
  findings.sort((a, b) => a.file.localeCompare(b.file))
  const missingFolders = scan.error === undefined
    ? baseline.folders.filter((folder) => !scan.tracked.some((file) => file.startsWith(`${folder}/`)))
    : []
  return {
    ok: scan.error === undefined && findings.length === 0 && missingFolders.length === 0 && scan.unreadable.length === 0,
    findings,
    missingFolders,
    unreadable: scan.unreadable,
    ...(scan.error === undefined ? {} : { error: scan.error })
  }
}

/**
 * The baseline for the tree as it stands, skipping `folders`; a folder with no tracked file is left out and named.
 * @param {string} root
 * @param {{ terms?: string[], folders?: string[] }} [options]
 */
export function initBaseline (root, { terms = loadTerms(), folders = [] } = {}) {
  const wanted = folders.map((folder) => folder.replace(/\/+$/, ''))
  const scan = scanCore(root, { terms, folders: wanted })
  if (scan.error !== undefined) throw new Error(scan.error)
  refuseUnreadable(scan)
  const kept = wanted.filter((folder) => scan.tracked.some((file) => file.startsWith(`${folder}/`)))
  const files = Object.fromEntries([...scan.hits].map(([file, hits]) => [file, hits.length]))
  return { baseline: { folders: kept, files }, leftOut: wanted.filter((folder) => !kept.includes(folder)) }
}

/**
 * The baseline with every count lowered to the tree's, files at zero and folders that are gone dropped; never raised.
 * @param {string} root
 * @param {{ terms?: string[], baseline?: { folders: string[], files: Record<string, number> } }} [options]
 */
export function updateBaseline (root, { terms = loadTerms(), baseline = loadBaseline() } = {}) {
  const scan = scanCore(root, { terms, folders: baseline.folders })
  if (scan.error !== undefined) throw new Error(scan.error)
  refuseUnreadable(scan)
  const files = {}
  for (const [file, base] of Object.entries(baseline.files)) {
    const count = Math.min(base, scan.hits.get(file)?.length ?? 0)
    if (count > 0) files[file] = count
  }
  const folders = baseline.folders.filter((folder) => scan.tracked.some((file) => file.startsWith(`${folder}/`)))
  return { folders, files }
}

/**
 * The baseline with each of `folders` added as one service (its files leave `files`), then each of `paths` set to the
 * count it has now (removed at zero). Throws for a folder with no tracked file and for a file this guard does not scan.
 * @param {string} root
 * @param {string[]} paths
 * @param {{ terms?: string[], baseline?: { folders: string[], files: Record<string, number> }, folders?: string[] }} [options]
 */
export function acceptFiles (root, paths, { terms = loadTerms(), baseline = loadBaseline(), folders: added = [] } = {}) {
  const folders = [...new Set([...baseline.folders, ...added.map((folder) => folder.replaceAll('\\', '/').replace(/\/+$/, ''))])]
  const scan = scanCore(root, { terms, folders })
  if (scan.error !== undefined) throw new Error(scan.error)
  refuseUnreadable(scan)
  const empty = folders.filter((folder) => !scan.tracked.some((file) => file.startsWith(`${folder}/`)))
  if (empty.length > 0) throw new Error(`no tracked file under ${empty.join(', ')}: a folder is listed only while it holds a service`)
  const files = Object.fromEntries(Object.entries(baseline.files).filter(([file]) => !folders.some((folder) => file.startsWith(`${folder}/`))))
  for (const raw of paths) {
    const file = raw.replaceAll('\\', '/')
    if (!scan.scanned.has(file)) throw new Error(`${file} is not a file this guard scans (a tracked .ts, .mts, .mjs, .js, .html or .css file under src/, outside src/packages/, the tests and the listed folders)`)
    const count = scan.hits.get(file)?.length ?? 0
    if (count > 0) files[file] = count
    else delete files[file]
  }
  return { folders, files }
}

function refuseUnreadable (scan) {
  if (scan.unreadable.length > 0) {
    throw new Error(`could not read ${scan.unreadable.map((entry) => `${entry.file} (${entry.error})`).join(', ')}: a baseline is not written from a partial scan`)
  }
}

/** What a failed check says: each failing file, the lines of a file over its count, and how to fix it. */
export function formatFailure (result) {
  const lines = []
  if (result.error !== undefined) lines.push('', result.error, '', 'Treating this as a failed scan, not a clean one.', '')
  const over = result.findings.filter((finding) => finding.kind === 'new' || finding.kind === 'grown')
  const stale = result.findings.filter((finding) => finding.kind === 'fell' || finding.kind === 'gone')
  if (over.length > 0) {
    lines.push('', 'Core code names a service more often than the baseline allows (CLAUDE.md Rule 25):', '')
    for (const { file, kind, count, baseline, hits } of over) {
      lines.push(`  ${file}  ${count} (baseline ${kind === 'new' ? 'none: a new file' : baseline})`)
      for (const hit of hits) lines.push(`    ${file}:${hit.line} [${hit.term}] ${hit.text}`)
    }
    lines.push(
      '',
      'Service code lives in its package under src/packages/, never in core: move the code there.',
      'Only a change that must add a name to code still waiting for its move (a sync of public main does this) runs',
      '`npm run check:integration-code -- --accept <path>`, or `--accept --folder <dir>` for a whole folder that is one',
      'service, and says why in the commit.'
    )
  }
  if (stale.length > 0 || result.missingFolders.length > 0) {
    lines.push('', 'The baseline holds more than the tree does (a move removed code, or a listed file or folder is gone):', '')
    for (const { file, kind, count, baseline } of stale) {
      lines.push(kind === 'gone' ? `  ${file}  baseline ${baseline}, no longer a scanned file` : `  ${file}  ${count} (baseline ${baseline})`)
    }
    for (const folder of result.missingFolders) lines.push(`  ${folder}/  listed, no tracked file under it`)
    lines.push('', 'Lock the move in: `npm run check:integration-code -- --update` lowers each count and drops what is gone, and never raises one.')
  }
  if (result.unreadable.length > 0) {
    lines.push('', 'Files this guard could not read -- unknown, not clean:', '')
    for (const { file, error } of result.unreadable) lines.push(`  ${file}  (${error})`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * The command line, as data: what to print on each stream and the exit code.
 * @param {string[]} argv
 * @param {{ root?: string, termsPath?: string | URL, baselinePath?: string | URL }} [options]
 */
export function runCli (argv, { root = process.cwd(), termsPath = TERMS_FILE, baselinePath = BASELINE_FILE } = {}) {
  const parsed = parseArgs(argv)
  if (typeof parsed === 'string') return { code: 2, out: '', err: `${parsed}\n` }
  const terms = loadTerms(termsPath)
  try {
    if (parsed.mode === 'init') {
      if (existsSync(baselinePath)) return { code: 1, out: '', err: `${named(baselinePath)} exists: --update lowers it, --accept raises one file\n` }
      const { baseline, leftOut } = initBaseline(root, { terms, folders: parsed.folders })
      writeFileSync(baselinePath, formatBaseline(baseline))
      const note = leftOut.length > 0 ? `\nLeft out, no tracked file under them: ${leftOut.join(', ')}` : ''
      return { code: 0, out: `Wrote ${named(baselinePath)}: ${Object.keys(baseline.files).length} files, ${baseline.folders.length} folders.${note}\n`, err: '' }
    }
    const baseline = loadBaseline(baselinePath)
    if (parsed.mode === 'update' || parsed.mode === 'accept') {
      const next = parsed.mode === 'update' ? updateBaseline(root, { terms, baseline }) : acceptFiles(root, parsed.paths, { terms, baseline, folders: parsed.folders })
      writeFileSync(baselinePath, formatBaseline(next))
      return { code: 0, out: `Baseline written: ${Object.keys(next.files).length} files, ${next.folders.length} folders.\n`, err: '' }
    }
    const result = checkIntegrationCode(root, { terms, baseline })
    if (!result.ok) return { code: 1, out: '', err: formatFailure(result) }
    return { code: 0, out: `No core file names a service beyond its baseline: ${Object.keys(baseline.files).length} files wait for their move, ${baseline.folders.length} folders are skipped as one service each.\n`, err: '' }
  } catch (err) {
    return { code: 1, out: '', err: `${err.message}\n` }
  }
}

function parseArgs (argv) {
  const parsed = { mode: 'check', paths: [], folders: [] }
  let target = null
  for (const arg of argv) {
    if (arg === '--init' || arg === '--update' || arg === '--accept') {
      if (parsed.mode !== 'check') return 'only one of --init, --update and --accept'
      parsed.mode = arg.slice(2)
      target = arg === '--accept' ? parsed.paths : null
    } else if (arg === '--folder') {
      target = parsed.folders
    } else if (!arg.startsWith('--') && target !== null) {
      target.push(arg)
    } else {
      return `unexpected argument: ${arg}`
    }
  }
  if (parsed.mode === 'accept' && parsed.paths.length === 0 && parsed.folders.length === 0) return '--accept needs at least one path or --folder'
  if (parsed.folders.length > 0 && parsed.mode !== 'init' && parsed.mode !== 'accept') return '--folder goes with --init or --accept only'
  return parsed
}

if (isInvokedDirectly(import.meta.url)) {
  const { code, out, err } = runCli(process.argv.slice(2))
  if (out !== '') process.stdout.write(out)
  if (err !== '') process.stderr.write(err)
  process.exit(code)
}
