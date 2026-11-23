// test:changed reads src/main/ src/preload/ src/renderer/ src/shared/ src/shim/
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

/** What carries a request from a page, a message, the developer route or a test into the install. */
const REQUEST_PATH = ['src/main/integrations/install-runner.ts', 'src/main/integrations/install-plan.ts', 'src/main/integrations/install-entry-points.ts', 'src/main/install/integration-install-test-hook.ts', 'src/main/dev/dev-integration-install.ts']

/** The one file of the request path that knows a folder's origin at all: the plan refuses it unless its own deps carry the flag. */
const PLAN = 'src/main/integrations/install-plan.ts'

/** Where the runner of a folder, its reading and its record are named. */
const NAMES_THE_FOLDER_RUNNER = /createUnpackedInstall|unpacked-install|unpacked-runner|unpackedRunnerDeps|folder-read|folder-files|readFolder|unpacked-store|createUnpackedStore/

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

const isComment = (line: string): boolean => /^\s*(\/\*\*|\*|\/\/)/.test(line)

describe('loading a folder as an integration cannot be asked for from outside', () => {
  it('is imported by exactly two files of the browser: the install\'s subsystem, which builds the runner, and the commands, which hold its type', () => {
    const files = ['src/main', 'src/preload', 'src/renderer', 'src/shared', 'src/shim', 'src/broker', 'src/contracts'].flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(500)
    const importers = files.filter((path) => !path.startsWith('src/main/unpacked/') && /from '[^']*\/unpacked\//.test(readFileSync(join(ROOT, path), 'utf8')))
    expect(importers).toEqual(['src/main/install/integration-install-subsystem.ts', 'src/main/integrations/unpacked-commands.ts'])
  })

  it('has the commands import it for types only, so a request can reach a runner that was built elsewhere and never build one', () => {
    const imports = readFileSync(join(ROOT, 'src/main/integrations/unpacked-commands.ts'), 'utf8').split('\n').filter((line) => /from '[^']*\/unpacked\//.test(line))
    expect(imports.length).toBeGreaterThan(0)
    expect(imports.filter((line) => !line.startsWith('import type '))).toEqual([])
  })

  it('has the domain of the Integrations page reach the folders only through the commands file, and the page\'s own files hold no runner', () => {
    const domain = readFileSync(join(ROOT, 'src/main/integrations/integrations-domain.ts'), 'utf8').split('\n').filter((line) => /unpacked/i.test(line) && !isComment(line))
    expect(domain.length).toBeGreaterThan(0)
    expect(domain.filter((line) => !/unpackedCommands|UnpackedCommandDeps|unpacked-commands|unpacked\.(decorate|handle)/.test(line))).toEqual([])
    const runner = ['src/main/integrations', 'src/main/pages'].flatMap(sourcesUnder).filter((path) => NAMES_THE_FOLDER_RUNNER.test(readFileSync(join(ROOT, path), 'utf8')) && path !== 'src/main/integrations/unpacked-commands.ts')
    expect(runner).toEqual([])
  })

  it('is named by no file a request travels through into the install, apart from the plan\'s refusal of a folder\'s origin', () => {
    const naming = REQUEST_PATH.filter((path) => /unpacked/i.test(readFileSync(join(ROOT, path), 'utf8')))
    expect(naming).toEqual([PLAN])
    const runner = REQUEST_PATH.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => NAMES_THE_FOLDER_RUNNER.test(line)).map((line) => `${path}: ${line.trim()}`))
    expect(runner).toEqual([])
  })

  it('has, in the plan, only the refusal and the flag it reads from its own deps, never from a request', () => {
    const lines = readFileSync(join(ROOT, PLAN), 'utf8').split('\n').filter((line) => /unpacked/i.test(line) && !isComment(line))
    expect(lines.length).toBeGreaterThan(0)
    const other = lines.filter((line) => !/isUnpackedOrigin|^\s*readonly unpacked\?: true|context\.unpacked|deps\.unpacked/.test(line))
    expect(other).toEqual([])
    expect(lines.some((line) => /request\.unpacked/.test(line))).toBe(false)
  })

  it('has no field of an install request to carry it', () => {
    const runner = readFileSync(join(ROOT, 'src/main/integrations/install-runner.ts'), 'utf8')
    const plan = readFileSync(join(ROOT, PLAN), 'utf8')
    const fields = [...fieldsOf(plan, 'InstallPlanRequest'), ...fieldsOf(runner, 'InstallRunRequest')]
    // `askedBy` is the origin of the page that asked and `read` the manifest an earlier step read: the plan takes its origin from that manifest and the flag only from its own deps.
    expect(fields.sort()).toEqual(['askedBy', 'boundMs', 'caller', 'hintedUrl', 'ids', 'page', 'read', 'signal'])
    // What a page's request carries is the content it names, the id it expects, the origin that asked and the sheet that answers: nothing says where files came from.
    const page = readFileSync(join(ROOT, 'src/main/integrations/page-install.ts'), 'utf8')
    expect(fieldsOf(page, 'PageInstall').sort()).toEqual(['askedBy', 'cid', 'package', 'sha256', 'sheet'])
  })

  it('sets the flag that lets the plan accept a folder\'s origin in one place: the deps the folder\'s runner makes', () => {
    const setting = ['src/main', 'src/preload', 'src/renderer', 'src/shared', 'src/shim'].flatMap(sourcesUnder).filter((path) => /\bunpacked: true\b/.test(readFileSync(join(ROOT, path), 'utf8')))
    expect(setting).toEqual([PLAN, 'src/main/unpacked/unpacked-runner.ts'])
  })

  it('never imports what a request reaches the install through, the renderer, the preload, IPC or Electron', () => {
    const own = sourcesUnder('src/main/unpacked')
    const imports = own.flatMap((path) => [...readFileSync(join(ROOT, path), 'utf8').matchAll(/from '([^']+)'/g)].map((match) => `${path}: ${match[1] ?? ''}`))
    const forbidden = imports.filter((line) => /: (electron|\.\.\/install\/|\.\.\/integrations\/install-entry-points|\.\.\/\.\.\/renderer|\.\.\/\.\.\/preload|\.\.\/ipc|\.\.\/\.\.\/shared\/ipc)/.test(line) || /\/ipc[^/]*\.js'?$/.test(line))
    expect(own.length).toBeGreaterThan(3)
    expect(forbidden).toEqual([])
  })
})
