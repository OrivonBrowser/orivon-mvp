// test:changed reads src/main/ src/preload/ src/renderer/ src/shared/
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

/** What carries a request from a page, a message, the developer route or a test into the install. */
const REQUEST_PATH = ['src/main/integrations/install-runner.ts', 'src/main/integrations/install-plan.ts', 'src/main/integrations/install-entry-points.ts', 'src/main/install/integration-install-test-hook.ts', 'src/main/dev/dev-integration-install.ts']

/** The one file of the request path that knows a folder's origin at all: the plan refuses it unless its own deps carry the flag. */
const PLAN = 'src/main/integrations/install-plan.ts'

/** The files the page and the questions use: the commands, their deps, the words and the slot. They hold the runner's type and never build a runner. */
const PAGE_SIDE = ['unpacked-commands.ts', 'unpacked-deps.ts', 'unpacked-words.ts', 'registry-unpacked.ts']

/** Every other source file here builds the install of a folder, reads it or keeps its record: the runner's own. A file added here is guarded as the runner's until it is named above. */
const RUNNER_MODULES = readdirSync(join(ROOT, 'src/main/unpacked')).filter((name) => name.endsWith('.ts') && !PAGE_SIDE.includes(name)).map((name) => name.slice(0, -3)).join('|')

/** An import of a runner file from outside this folder, and one from a file beside it. */
const RUNNER_FROM_OUTSIDE = new RegExp(`from '[^']*/unpacked/(${RUNNER_MODULES})\\.js'`)
const RUNNER_FROM_BESIDE = new RegExp(`from '\\./(${RUNNER_MODULES})\\.js'`)

/** The one import of `../install/` in this folder: the deps build the caller of a question with the helper the install's watchers share, which is no entry into the install. */
const QUESTION_CALLER_IMPORT = 'src/main/unpacked/unpacked-deps.ts: ../install/dialog-caller.js'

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
  it('has its runner imported from outside by one file of the browser: the install\'s subsystem, which builds it', () => {
    const files = ['src/main', 'src/preload', 'src/renderer', 'src/shared', 'src/broker', 'src/contracts'].flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(500)
    const importers = files.filter((path) => !path.startsWith('src/main/unpacked/') && RUNNER_FROM_OUTSIDE.test(readFileSync(join(ROOT, path), 'utf8')))
    expect(importers).toEqual(['src/main/install/integration-install-subsystem.ts'])
  })

  it('has the page\'s side import the runner for types only, so a request can reach a runner that was built elsewhere and never build one', () => {
    const imports = PAGE_SIDE.flatMap((name) => readFileSync(join(ROOT, 'src/main/unpacked', name), 'utf8').split('\n').filter((line) => RUNNER_FROM_BESIDE.test(line)).map((line) => `${name}: ${line.trim()}`))
    expect(imports.some((line) => line.startsWith('unpacked-commands.ts: '))).toBe(true)
    expect(imports.filter((line) => !line.includes(': import type '))).toEqual([])
  })

  it('has the domain of the Integrations page reach the folders only through the commands file, and the page\'s own files hold no runner', () => {
    const domain = readFileSync(join(ROOT, 'src/main/integrations/integrations-domain.ts'), 'utf8').split('\n').filter((line) => /unpacked/i.test(line) && !isComment(line))
    expect(domain.length).toBeGreaterThan(0)
    expect(domain.filter((line) => !/unpackedCommands|UnpackedCommandDeps|unpacked-commands|unpacked\.(decorate|handle)/.test(line))).toEqual([])
    const runner = ['src/main/integrations', 'src/main/pages'].flatMap(sourcesUnder).filter((path) => NAMES_THE_FOLDER_RUNNER.test(readFileSync(join(ROOT, path), 'utf8')))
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
    const setting = ['src/main', 'src/preload', 'src/renderer', 'src/shared'].flatMap(sourcesUnder).filter((path) => /\bunpacked: true\b/.test(readFileSync(join(ROOT, path), 'utf8')))
    expect(setting).toEqual([PLAN, 'src/main/unpacked/unpacked-runner.ts'])
  })

  it('never imports what a request reaches the install through, the renderer, the preload, IPC or Electron', () => {
    const own = sourcesUnder('src/main/unpacked')
    const imports = own.flatMap((path) => [...readFileSync(join(ROOT, path), 'utf8').matchAll(/from '([^']+)'/g)].map((match) => `${path}: ${match[1] ?? ''}`))
    const forbidden = imports.filter((line) => /: (electron|\.\.\/install\/|\.\.\/integrations\/install-entry-points|\.\.\/\.\.\/renderer|\.\.\/\.\.\/preload|\.\.\/ipc|\.\.\/\.\.\/shared\/ipc)/.test(line) || /\/ipc[^/]*\.js'?$/.test(line))
    expect(own.length).toBeGreaterThan(3)
    expect(forbidden.filter((line) => line !== QUESTION_CALLER_IMPORT)).toEqual([])
  })
})
