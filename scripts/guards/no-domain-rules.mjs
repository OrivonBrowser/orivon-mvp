/**
 * Fails the build if src/ or test/ names a top-level domain the browser holds no rule about.
 *
 * A proxy or a tunnel integration that resolves a top-level domain on its own is FOUND to do so from what a tab on it
 * opens (src/protocols/found-domains.ts), and a name under it is looked up by that carrier and no other route. The
 * core therefore carries no rule, list, refusal sentence, search keyword or fixture that names such a domain: one
 * rule for one domain is a rule the next network's domain would need again, and what a carrier resolves is the
 * carrier's business, not the browser's.
 *
 * The labels are in scripts/guards/no-domain-rules.labels.json, so the data names them and this code does not. A label is
 * matched case-insensitively anywhere in a line (an identifier such as `isXHost` is the same rule spelled in code),
 * so a label that is also a fragment of common words does not belong there. A file that has to carry one for its own
 * format is in ALLOWED_FILES with the reason.
 *
 * SCOPE: git-tracked text files under src/ and test/, every line, comments included. Regex over lines, not an AST
 * (scripts/guards/README.md limits a guard to `node:*` builtins). A file with a NUL byte is binary and skipped.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isInvokedDirectly, trackedFiles } from '../lib/cli.mjs'

/** The files that may name a label, each with why. */
export const ALLOWED_FILES = new Map([
  ['src/protocols/resolution/contenthash.ts', 'the codec names ENS\'s contenthash record format gives its entries, which say nothing about how a name is looked up'],
  ['src/standards/record-types/unread-codes.json', 'the names of the contenthash codes no record type reads, which only word an unsupported record and say nothing about how a name is looked up']
])

/** The directories scanned. */
export const SCANNED_DIRECTORIES = ['src/', 'test/']

/**
 * The labels no scanned file may name.
 * @param {string | URL} [path] The data file, by default the one beside this script.
 * @returns {string[]}
 */
export function loadLabels (path = new URL('./no-domain-rules.labels.json', import.meta.url)) {
  const labels = JSON.parse(readFileSync(path, 'utf8')).labels
  if (!Array.isArray(labels) || labels.length === 0 || labels.some((label) => typeof label !== 'string' || !/^[a-z0-9-]+$/.test(label))) {
    throw new Error(`${String(path)}: "labels" must be a non-empty list of lowercase labels`)
  }
  return labels
}

/**
 * @param {string} root Directory to check, typically the repo root.
 * @param {{ labels?: string[], allowed?: Map<string, string> }} [options]
 * @returns {{ ok: boolean, offenders: Array<{file: string, line: number, label: string, text: string}>,
 *   unreadable: Array<{file: string, error: string}>, error?: string }}
 */
export function checkNoDomainRules (root, { labels = loadLabels(), allowed = ALLOWED_FILES } = {}) {
  const offenders = []
  const unreadable = []
  let files
  try {
    files = trackedFiles(root)
  } catch (err) {
    return { ok: false, offenders, unreadable, error: `could not list git-tracked files under ${root}: ${err.message}` }
  }
  const lowered = labels.map((label) => label.toLowerCase())

  for (const file of files) {
    if (!SCANNED_DIRECTORIES.some((directory) => file.startsWith(directory)) || allowed.has(file)) continue
    let text
    try {
      text = readFileSync(join(root, file), 'utf8')
    } catch (err) {
      // Tracked and unreadable: its contents are unknown, not clean.
      unreadable.push({ file, error: err.code ?? String(err) })
      continue
    }
    if (text.includes('\0')) continue
    text.split('\n').forEach((line, index) => {
      const found = lowered.find((label) => line.toLowerCase().includes(label))
      if (found !== undefined) offenders.push({ file, line: index + 1, label: found, text: line.trim().slice(0, 160) })
    })
  }

  offenders.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
  unreadable.sort((a, b) => a.file.localeCompare(b.file))
  return { ok: offenders.length === 0 && unreadable.length === 0, offenders, unreadable }
}

if (isInvokedDirectly(import.meta.url)) {
  const result = checkNoDomainRules(process.cwd())
  if (!result.ok) {
    if (result.error !== undefined) console.error(`\n${result.error}\n\nTreating this as a failed scan, not a clean one.\n`)
    if (result.offenders.length > 0) {
      console.error('\nA top-level domain the browser holds no rule about is named where only the carrier that resolves it may care:\n')
      for (const { file, line, label, text } of result.offenders) console.error(`  ${file}:${line}  [${label}]  ${text}`)
      console.error(
        '\nA proxy or a tunnel integration is found to resolve such a domain (src/protocols/found-domains.ts), and a' +
        '\nname under it is looked up by that carrier alone: no rule, list, sentence, keyword or fixture of the core names' +
        '\nit. Use the found-domain rule, or a neutral test label such as `.tunnelled`. The labels are in' +
        '\nscripts/guards/no-domain-rules.labels.json; a file whose own format needs one goes in ALLOWED_FILES with its reason.\n'
      )
    }
    if (result.unreadable.length > 0) {
      console.error('\nFiles this guard could not read -- unknown, not clean:\n')
      for (const { file, error } of result.unreadable) console.error(`  ${file}  (${error})`)
      console.error('')
    }
    process.exit(1)
  }
  console.log(`No label of scripts/guards/no-domain-rules.labels.json is named in src/ or test/ outside ${ALLOWED_FILES.size} allowed file${ALLOWED_FILES.size === 1 ? '' : 's'}.`)
}
