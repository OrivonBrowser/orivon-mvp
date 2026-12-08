/**
 * Fails the build if the files of the conformance runner import anything outside the runner.
 * The runner runs outside the browser (install-time checks and tooling) and must stay free of Electron and broker state.
 *
 * Each listed file may import only the other listed files, the JSON modules of src/standards/official/, src/contracts/ and
 * src/broker/policy/standard-code.ts, which imports nothing. A file of src/standards/ that is not listed (risk-table, call-context,
 * record-identity, record-types/, schemes/) reaches the broker, so it is no more allowed here than electron or node:*. The SDK copies
 * these files as they are, so a new import is a file it would be missing: the list changes in the same commit.
 *
 * The SDK also runs them under plain Node, which strips types and transforms nothing else. Each file is therefore put through Node's own
 * stripper (`module.stripTypeScriptTypes`), which refuses what a transform would have to run: a constructor parameter property, an `enum`,
 * a `namespace`, `import x = require(...)`. It is the parser the SDK's Node uses, so the guard cannot disagree with it; TypeScript 7 ships
 * no in-process parser to walk instead.
 */
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { join, posix } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'

const STANDARD_CODE = 'src/broker/policy/standard-code.ts'

/** The files that make up the runner, root-relative. Order is the reading order, not alphabetical. */
export const STANDARDS_PURE_FILES = [
  'src/standards/floors.ts',
  'src/standards/type-spec.ts',
  'src/standards/module-format.ts',
  'src/standards/call-shape.ts',
  'src/standards/conformance.ts',
  'src/standards/canonical-json.ts',
  'src/standards/validate-support.ts',
  'src/standards/validate-decoder.ts',
  'src/standards/validate-confirm.ts',
  'src/standards/validate-meter.ts',
  'src/standards/validate-module.ts',
  'src/standards/wasm-limits.ts',
  'src/standards/registry.ts',
  'src/standards/meter.ts',
  'src/standards/decoders/hidden-characters.ts',
  'src/standards/official/index.ts',
  STANDARD_CODE
]

/**
 * Forms that name a module WITHOUT a `from` clause, so the specifier check below cannot see them: a side-effect import, a dynamic
 * import and a CommonJS require. Each is a violation on its own.
 */
const UNSPECIFIED_REFERENCE_PATTERNS = [/\bimport\s*[('"`]/, /\brequire\s*\(/]

/** Every module specifier named in a `from` clause, import or export alike. */
const SPECIFIER_PATTERN = /\bfrom\s*['"`]([^'"`]+)['"`]/g

const OFFICIAL_JSON = /^src\/standards\/official\/[a-z0-9-]+\.json$/

/** Removes line and block comments so prose about importing does not trip the check. Naive on purpose, as contracts-pure.mjs is: it does not track string literals. */
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')

/** Why Node's type stripping refuses `source`, or null when it runs as it is. The stripper's experimental-feature warning is muted for the call: it would print on every run of the guard. */
function strippingRefusal (source) {
  const { emitWarning } = process
  process.emitWarning = () => {}
  try {
    stripTypeScriptTypes(source, { mode: 'strip' })
    return null
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0] : String(error)
  } finally {
    process.emitWarning = emitWarning
  }
}

/** The root-relative path a specifier names from `file`, with `.js` read as the `.ts` it stands for; null for a package or a `node:` module. */
function resolveSpecifier (file, specifier) {
  if (!specifier.startsWith('.')) return null
  return posix.join(posix.dirname(file), specifier).replace(/\.js$/, '.ts')
}

function allowed (file, resolved) {
  if (file === STANDARD_CODE || resolved === null) return false
  return resolved.startsWith('src/contracts/') || STANDARDS_PURE_FILES.includes(resolved) || OFFICIAL_JSON.test(resolved)
}

/**
 * @param {string} root Directory containing the src tree to check.
 * @returns {{ ok: boolean, offenders: string[], missing: string[] }}
 *   `offenders` are `<file> names <specifier>` lines, one for each import outside what the file may import; `missing` are listed files
 *   that are absent, which would otherwise drop out of the guard unseen. Both are root-relative, sorted and forward-slashed.
 */
export function checkStandardsArePure (root) {
  const offenders = []
  const missing = []
  for (const file of STANDARDS_PURE_FILES) {
    let raw
    try {
      raw = readFileSync(join(root, file), 'utf8')
    } catch {
      missing.push(file)
      continue
    }
    const source = stripComments(raw)
    const refusal = strippingRefusal(raw)
    if (refusal !== null) offenders.push(`${file} cannot be type-stripped by Node: ${refusal}`)
    if (UNSPECIFIED_REFERENCE_PATTERNS.some((pattern) => pattern.test(source))) offenders.push(`${file} names a module without a from clause`)
    for (const [, specifier] of source.matchAll(SPECIFIER_PATTERN)) {
      if (!allowed(file, resolveSpecifier(file, specifier))) offenders.push(`${file} names ${specifier}`)
    }
  }
  return { ok: offenders.length === 0 && missing.length === 0, offenders: offenders.sort(), missing: missing.sort() }
}

if (isInvokedDirectly(import.meta.url)) {
  const { ok, offenders, missing } = checkStandardsArePure(process.cwd())
  if (!ok) {
    if (missing.length > 0) {
      console.error('\nA file of the conformance runner is missing. Fix the list in scripts/guards/standards-pure.mjs and the SDK that copies it:\n')
      for (const file of missing) console.error(`  ${file}`)
    }
    if (offenders.length > 0) {
      console.error('\nThe conformance runner may import only its own files, src/contracts/ and src/broker/policy/standard-code.ts, and must run under Node\'s type stripping. These do more:\n')
      for (const offender of offenders) console.error(`  ${offender}`)
      console.error(
        '\nNot allowed: electron, node:*, any package, the broker, the loader, or a file of src/standards/ that is not on the list.' +
        '\nA file the runner now needs goes on the list in this script, and into what the SDK copies; one that reaches the broker stays out.' +
        '\nA file Node cannot type-strip uses TypeScript that needs a transform (a parameter property, enum, namespace): write it as plain fields and assignments.\n'
      )
    }
    process.exit(1)
  }
  console.log(`The conformance runner (${STANDARDS_PURE_FILES.length} files) imports nothing outside itself and runs under Node's type stripping.`)
}
