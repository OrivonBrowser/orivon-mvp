/**
 * `npm run qa` and `npm run qa:visual`: build the e2e bundle, run the QA
 * specs headless with pixel comparison on, then write the inspection sheet
 * whether or not the specs passed. A failed build stops before any of that, so
 * the sheet never describes an earlier run. The exit code is the specs'. Extra
 * arguments go to vitest (for example `-t "<test name>"`).
 */
import { existsSync, readdirSync } from 'node:fs'
import { isInvokedDirectly, spawnCommandSync } from '../lib/cli.mjs'

const VISUAL_NAME = /^e2e-qa-visual.*\.test\.ts$/

/** The visual-state specs in `folder` (a path from the repository root, without a closing slash), sorted, as paths from the root; none when the folder does not exist. */
function visualSpecsIn (folder) {
  const directory = new URL(`../../${folder}/`, import.meta.url)
  return existsSync(directory) ? readdirSync(directory).filter((name) => VISUAL_NAME.test(name)).sort().map((name) => `${folder}/${name}`) : []
}

/**
 * Every `e2e-qa-visual*.test.ts` spec, found by its name, so a new visual spec runs without being listed here: those of `test/qa` first,
 * then those a package keeps in its own `e2e/` folder, package by package.
 */
const visualStates = [
  ...visualSpecsIn('test/qa'),
  ...readdirSync(new URL('../../src/packages/', import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    .flatMap((name) => visualSpecsIn(`src/packages/${name}/e2e`))
]

export const VISUAL_SPECS = ['test/qa/qa-visual.test.ts', 'test/qa/e2e-qa-audit.test.ts', ...visualStates]
export const QA_SPECS = ['test/qa/qa-visual.test.ts', 'test/qa/qa-evidence.test.ts', 'test/qa/e2e-qa-audit.test.ts', ...visualStates, 'test/qa/e2e-qa-evidence.test.ts', 'test/qa/e2e-qa-journey.test.ts', 'test/qa/e2e-qa-adversarial.test.ts']

function run (command, args, env = {}) {
  const result = spawnCommandSync(command, args, { env: { ...process.env, ...env } })
  return result.error === undefined ? result.status ?? 1 : 1
}

/** @param {string | undefined} mode @returns {string[]} */
export function specsFor (mode) {
  if (mode === 'all') return QA_SPECS
  if (mode === 'visual') return VISUAL_SPECS
  throw new Error(`unknown qa mode ${JSON.stringify(mode)}: use "all" or "visual"`)
}

if (isInvokedDirectly(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2)
  let specs
  try { specs = specsFor(mode) } catch (error) { console.error(String(error.message)); process.exit(2) }
  if (run('node', ['scripts/build/build-e2e.mjs']) !== 0) {
    console.error('The e2e build failed; nothing was run and the inspection sheet was not rewritten.')
    process.exit(1)
  }
  const status = run('node', ['scripts/run/run-headless.mjs', 'npx', 'vitest', 'run', '--config', 'test/vitest.e2e.config.ts', ...specs, ...rest], { ORIVON_QA_PIXELS: '1' })
  run('node', ['scripts/qa/qa-report.mjs'])
  process.exit(status)
}
