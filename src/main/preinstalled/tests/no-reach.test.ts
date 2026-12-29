// test:changed reads src/main/ src/preload/ src/renderer/ src/shared/
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

/** The one file outside the folder that starts the pre-install, and hands it the install's own parts. */
const WIRING = 'src/main/install/integration-install-subsystem.ts'

/** The one other file that imports from the folder: it lends the packages' door the earlier settings (`carry-inputs.ts`), which reaches nothing of the pre-install. */
const CARRY_WIRING = 'src/main/index.ts'

/** The third: it seats the subsystem that tells the name router which listed resolvers are not added, before the router's first table (`pending-seed.ts`), which starts and runs nothing. */
const SEED_WIRING = 'src/main/subsystems.ts'

/** What carries a request from a page, a message, the developer route or a test into the install. */
const REQUEST_PATH = ['src/main/integrations/install-runner.ts', 'src/main/integrations/install-plan.ts', 'src/main/integrations/install-entry-points.ts', 'src/main/install/integration-install-test-hook.ts', 'src/main/dev/dev-integration-install.ts']

const NAMES_THE_PATH = /preinstall|answerAsDrawn|filesFetch|FILES_RESOLVER|embeddedPackets|readPacketFolder/i

function sourcesUnder (folder: string): string[] {
  return readdirSync(join(ROOT, folder)).flatMap((name) => {
    const path = `${folder}/${name}`
    if (name === 'node_modules' || name === 'tests') return []
    if (statSync(join(ROOT, path)).isDirectory()) return sourcesUnder(path)
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : []
  })
}

/** The names of the fields an interface declares at its top level. */
function fieldsOf (text: string, name: string): string[] {
  const start = text.indexOf(`export interface ${name}`)
  const body = text.slice(text.indexOf('{', start) + 1, text.indexOf('\n}', start))
  return [...body.matchAll(/^ {2}readonly (\w+)\??:/gm)].map((match) => match[1] ?? '')
}

describe('the pre-install of the sites a build lists cannot be asked for from outside', () => {
  it('is started by one file of the browser, the one with the install\'s own parts, and imported by two others that start nothing; the list of what the build carries takes the type of a site alone', () => {
    const files = ['src/main', 'src/preload', 'src/renderer', 'src/shared', 'src/broker', 'src/contracts', 'src/packages'].flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(500)
    const importers = files.filter((path) => !path.startsWith('src/main/preinstalled/') && /from '[^']*\/preinstalled\//.test(readFileSync(join(ROOT, path), 'utf8')))
    const list = 'src/packages/preinstalled.ts'
    expect(importers).toEqual([CARRY_WIRING, WIRING, SEED_WIRING, list])
    expect(readFileSync(join(ROOT, list), 'utf8')).not.toMatch(/^(?:import|export) (?!type )[^\n]*\/preinstalled\//m)
    // One of the others takes the carry's inputs and nothing that starts, runs or lists a pre-install, and that module imports nothing of its folder.
    const fromFolder = (path: string): string[] => [...readFileSync(join(ROOT, path), 'utf8').matchAll(/from '[^']*\/preinstalled\/([^']+)'/g)].map((match) => match[1] ?? '')
    expect(fromFolder(list)).toEqual(['sites.js'])
    expect(fromFolder(CARRY_WIRING)).toEqual(['carry-inputs.js'])
    expect(readFileSync(join(ROOT, 'src/main/preinstalled/carry-inputs.ts'), 'utf8')).not.toMatch(/from '\.\//)
    // The third takes the seed and nothing else of the folder, and the seed imports nothing that starts, runs, retries or launches a pre-install.
    expect(fromFolder(SEED_WIRING)).toEqual(['pending-seed.js'])
    expect(readFileSync(join(ROOT, 'src/main/preinstalled/pending-seed.ts'), 'utf8')).not.toMatch(/from '\.\/(?:start|run|try-again|launch|as-drawn|store|snapshot)\.js'/)
  })

  it('is named by no file a request travels through into the install', () => {
    const offending = REQUEST_PATH.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => NAMES_THE_PATH.test(line)).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('has no field of an install request to carry it: a request names a site, the ids, the tab, a wait, a way to stop, the page that asked with what it checks and the manifest of the site that page named, read already, and nothing else', () => {
    const runner = readFileSync(join(ROOT, 'src/main/integrations/install-runner.ts'), 'utf8')
    const plan = readFileSync(join(ROOT, 'src/main/integrations/install-plan.ts'), 'utf8')
    expect([...fieldsOf(plan, 'InstallPlanRequest'), ...fieldsOf(runner, 'InstallRunRequest')].sort()).toEqual(['askedBy', 'boundMs', 'caller', 'hintedUrl', 'ids', 'page', 'read', 'signal'])
  })

  it('marks rows as the build\'s own from one file only, the pre-install\'s start, never from a request\'s path', () => {
    const files = ['src/main', 'src/preload', 'src/renderer', 'src/shared', 'src/broker', 'src/packages'].flatMap(sourcesUnder)
    // A value set for the runner's `addedByBuild`, or the question built: a parameter typed `AddedByBuild` sets nothing.
    const setters = files.filter((path) => /\baddedByBuild:(?!\s*AddedByBuild\b)|\baddedByBuildOf\(/.test(readFileSync(join(ROOT, path), 'utf8').replace(/export function addedByBuildOf\b/, '')))
    expect(setters).toEqual(['src/main/preinstalled/start.ts'])
  })

  it('hands the runner the way of a package the build carries (no test host) from one file only, the pre-install\'s start, never from a request\'s path', () => {
    const files = ['src/main', 'src/preload', 'src/renderer', 'src/shared', 'src/broker', 'src/packages'].flatMap(sourcesUnder)
    const source = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
    // A value set for the runner's `carriedByBuild` (a field, or the shorthand of a variable of that name), or the question built: a parameter typed `CarriedByBuild` and a read of the field set nothing.
    const setters = files.filter((path) => /\bcarriedByBuild:(?!\s*CarriedByBuild\b)|(?<![.\w])carriedByBuild\s*[,}]|\bcameWithBuildOf\(/.test(source(path).replace(/export function cameWithBuildOf\b/, '')))
    expect(setters).toEqual(['src/main/preinstalled/start.ts'])
    // The checks of one declaration take the way from the runner's field in one file, and nothing else sets `carried` on the conformance deps or asks the field.
    const asking = files.filter((path) => /(?<![.\w])isCarriedByBuild\(/.test(source(path).replace(/export function isCarriedByBuild\b/, '')))
    expect(asking).toEqual(['src/main/integrations/item-run-checks.ts'])
    const conformance = files.filter((path) => /\? \{ carried \}/.test(source(path)))
    expect(conformance).toEqual(['src/main/integrations/item-run-checks.ts'])
  })

  it('asks for the build\'s path from the two starts of the install subsystem that add what the build carries, and from no other start: a person\'s Try again makes every check', () => {
    const files = ['src/main', 'src/preload', 'src/renderer', 'src/shared', 'src/broker', 'src/packages'].flatMap(sourcesUnder)
    // Only the file that wires the install sets the field a start reads (`testHosts`), through one helper; the field's declaration (`testHosts?:`) sets nothing.
    expect(files.filter((path) => /\btestHosts\s*:/.test(readFileSync(join(ROOT, path), 'utf8')))).toEqual([WIRING])
    const wiring = readFileSync(join(ROOT, WIRING), 'utf8')
    expect(wiring.match(/\btestHosts\s*:/g)).toHaveLength(1)
    expect(wiring.match(/\bnotForCarried\(/g)).toHaveLength(2)
    // A start adds the listed packets but those a person adds themselves, and no other list.
    expect(wiring).toContain('const startPackets = listed.packets.filter((packet) => !isOfferedOnly(packet))')
    expect(wiring).toMatch(/startPreinstalls\(notForCarried\(startPackets\)\)/)
    expect(wiring).toMatch(/retryPreinstalls\(notForCarried\(\[\.\.\.listed\.packets, \.\.\.listed\.sites\]\)/)
    // The Try again, and the vendored sites' start, are made with the deps as they stand.
    expect(wiring).toMatch(/run: async \(sites\) => await startPreinstalls\(preinstallOf\(sites\)\)/)
    expect(wiring).toMatch(/startPreinstalls\(preinstallOf\(listed\.sites\)\)/)
  })

  it('reads its test sites only where the compiled-in developer flag is set', () => {
    const text = readFileSync(join(ROOT, 'src/main/preinstalled/listed.ts'), 'utf8')
    expect(text).toContain('if (!SEAM_ENABLED) return compiled()')
    expect(text.indexOf("env['ORIVON_TEST_PREINSTALLED_SITES']")).toBeGreaterThan(text.indexOf('if (!SEAM_ENABLED) return compiled()'))
    expect(text.indexOf("env['ORIVON_TEST_PACKET_CHECKS']")).toBeGreaterThan(text.indexOf('if (!SEAM_ENABLED) return compiled()'))
  })
})
