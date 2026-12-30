// Sites that `orivon-sdk build` made with orivon-jvm-wasm and the real Java, opened as a developer opens them: a static server on
// loopback, the address typed into the bar, and the browser's own question answered on its panel. Nothing is granted by a test hook.
//
// Opt-in, and reported as skipped otherwise: the sites are made outside this repository, by orivon-jvm-wasm's tests/site/build.mjs,
// with PACKAGES naming orivon-jvm-wasm 0.1.1 or later, and ORIVON_JVM_SITES names the folder it wrote, which holds sites.json.
//
//   ORIVON_JVM_SITES=<folder> node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-jvm-plugin-sites.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { installFolder, serveFolder, type SiteServer } from '../app-loading/built-site-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { answerAccepting, answerAndRead, noNativeDialogs, stubNativeDialogs, type QuestionText } from '../support/question-support.js'
import { findViewShowing, waitFor } from '../support/smoke-helpers.mjs'

const FOLDER = process.env['ORIVON_JVM_SITES']
const LISTED = FOLDER === undefined ? undefined : join(FOLDER, 'sites.json')
type Sites = Record<string, { readonly folder: string, readonly port?: number } | undefined>
const sites: Sites = LISTED !== undefined && existsSync(LISTED) ? JSON.parse(readFileSync(LISTED, 'utf8')) as Sites : {}
const MISSING = Object.keys(sites).length === 0
if (MISSING) console.warn('\n*** e2e-jvm-plugin-sites: THE SITES WITH JAVA ARE NOT TESTED. Name the folder orivon-jvm-wasm\'s tests/site/build.mjs wrote in ORIVON_JVM_SITES. ***\n')

/** A start of Java compiles a program of tens of megabytes the first time. */
const JAVA_MS = 120_000
const TEST_MS = 300_000

let app: ElectronApplication
let chrome: Page
const servers: SiteServer[] = []
const folders: string[] = []

interface Opened { readonly view: Page, readonly origin: string, readonly asked: QuestionText, /** What the page's console said since the site was accepted. */ readonly said: Array<{ type: string, text: string }> }

const shown = async (view: Page, selector: string): Promise<string> => await view.evaluate((which) => document.querySelector(which)?.textContent ?? '', selector)
/** Waits until the text of `selector` holds `part`; the text either way, so that a failure shows what stood there. */
async function until (view: Page, selector: string, part: string | RegExp, ms = JAVA_MS): Promise<string> {
  let text = ''
  await waitFor(async () => { text = await shown(view, selector).catch(() => ''); return typeof part === 'string' ? text.includes(part) : part.test(text) }, ms)
  return text
}

const viewAt = (origin: string): Page | undefined => findViewShowing(app, chrome, `${origin}/`) as unknown as Page | undefined

async function serve (folder: string): Promise<string> {
  const server = await serveFolder({ dir: folder, withManifest: false })
  servers.push(server)
  return server.origin
}

/** Opens a built site, accepts what it asks, and loads it anew so that its console is heard from its first line. */
async function open (folder: string): Promise<Opened> {
  const origin = await serve(folder)
  void visit(app, chrome, `${origin}/`).catch(() => {})
  const asked = await answerAccepting(app, 30_000)
  let view: Page | undefined
  const routed = await waitFor(async () => {
    view = viewAt(origin)
    return view !== undefined && await view.evaluate(() => !/\[native code\]/.test(String(globalThis.fetch))).catch(() => false)
  }, 30_000)
  expect(routed, 'the accepted page became the site\'s own tab').toBe(true)
  const said: Array<{ type: string, text: string }> = []
  view = viewAt(origin) as Page
  view.on('console', (message) => { said.push({ type: message.type(), text: message.text() }) })
  view.on('pageerror', (error) => { said.push({ type: 'pageerror', text: error.message }) })
  await view.reload()
  return { view, origin, asked, said }
}

async function waitForPopup (): Promise<Page> {
  let popup: Page | undefined
  await waitFor(() => { popup = app.windows().find((page) => page.url().includes('/site-info/') && !page.isClosed()); return popup !== undefined }, 10_000)
  if (popup === undefined) throw new Error('the popup of the key did not open')
  await popup.waitForSelector('.site-header')
  return popup
}

const siteOf = (name: string): string => {
  const found = sites[name]
  if (found === undefined) throw new Error(`${String(LISTED)} holds no site "${name}": make it with tests/site/build.mjs`)
  return found.folder
}

/** A copy of a built site with `change` made to it. */
function altered (name: string, change: (folder: string) => void): string {
  const root = mkdtempSync(join(tmpdir(), 'orivon-java-site-'))
  folders.push(root)
  const folder = join(root, 'site')
  cpSync(siteOf(name), folder, { recursive: true })
  change(folder)
  return folder
}

/** ORIVON_JVM_PICTURES names a folder for what the sites look like. */
async function picture (view: Page, name: string): Promise<void> {
  const folder = process.env['ORIVON_JVM_PICTURES']
  if (folder !== undefined) await view.screenshot({ path: join(folder, `${name}.png`) })
}

const red = (said: Opened['said']): string[] => said.filter(({ type }) => type === 'error' || type === 'pageerror').map(({ text }) => text)

interface Run { out: string, err: string, first?: number, spawned?: number, ended?: number, code?: number | null, signal?: string | null, error?: string, pid?: number }
/** One start of Java by the site `code`, to its end. */
async function run (view: Page, name: string, args: string[], { how = 'java', jar = 'site', vm = [] as string[] } = {}): Promise<Run> {
  await view.evaluate(({ name, how, jar, vm, args }) => { (globalThis as unknown as { run: (...a: unknown[]) => void }).run(name, how, jar, vm, args) }, { name, how, jar, vm, args })
  const state = async (): Promise<Run> => await view.evaluate((name) => (globalThis as unknown as { stateOf: (name: string) => Run }).stateOf(name), name)
  let last = await state()
  await waitFor(async () => { last = await state(); return last.ended !== undefined }, JAVA_MS)
  return last
}

describe.skipIf(MISSING)(`sites the plugin built, with Java itself${MISSING ? ' (SKIPPED: ORIVON_JVM_SITES is not set)' : ''}`, () => {
  beforeAll(async () => {
    ({ app, chrome } = await launchShell({ env: { ORIVON_DEV_ORIGINS: '0' } }))
    await stubNativeDialogs(app)
  }, 120_000)
  afterAll(async () => {
    expect(await noNativeDialogs(app)).toEqual([])
    await closeElectronApp(app)
    for (const server of servers) await server.close()
    for (const folder of folders) rmSync(folder, { recursive: true, force: true })
    expect(await assertNoElectronSurvivors()).toEqual([])
  }, 60_000)

  it('a jar with its console: what it prints, what is typed to it, and its exit code', async () => {
    const { view, asked, said } = await open(siteOf('console'))
    console.log(`asked: ${JSON.stringify(asked)}`)
    expect(await until(view, '#output', 'What is your name? ')).toContain('What is your name? ')
    expect(await shown(view, '#status')).toBe('Java is running.')
    await picture(view, 'console')
    await view.fill('#line', 'Zoe \u00e9')
    await view.press('#line', 'Enter')
    expect(await until(view, '#output', 'letters.')).toContain('Hello, Zoe \u00e9, 5 letters.')
    await view.fill('#line', 'bye')
    await view.press('#line', 'Enter')
    expect(await until(view, '#status', 'ended')).toMatch(/^Java ended with code 3\.\n/)
    expect(await until(view, '#output', 'Goodbye.')).toContain('Goodbye.')
    expect(red(said)).toEqual([])
  }, TEST_MS)

  it('a person who says no is told so by the site, which starts nothing', async () => {
    const origin = await serve(siteOf('console'))
    void visit(app, chrome, `${origin}/`).catch(() => {})
    const asked = await answerAndRead(app, 'Close')
    expect(asked.origin).toContain(new URL(origin).host)
    let view: Page | undefined
    let status = ''
    await waitFor(async () => { view = viewAt(origin); if (view !== undefined) status = await shown(view, '#status').catch(() => ''); return status.includes('not started') }, 30_000)
    expect(status).toBe('Java was not started: this site was not allowed what it asks for. Answer the question to start it, or press the key beside the address to allow it.')
    expect(await shown(view as unknown as Page, '#output')).toBe('')
    // The key beside the address gives the permission back.
    await chrome.click('#site-permissions-btn')
    const popup = await waitForPopup()
    await popup.click('.switch:not(.on)')
    await popup.click('button.btn-primary:has-text("Confirm")')
    await popup.click('button:has-text("Reload")')
    let now: Page | undefined
    expect(await waitFor(async () => { now = viewAt(origin); return now !== undefined && (await shown(now, '#output').catch(() => '')).includes('What is your name? ') }, JAVA_MS)).toBe(true)
  }, TEST_MS)

  it('a jar that serves its page, shown in the site\'s frame', async () => {
    const { view, said, asked } = await open(siteOf('page'))
    console.log(`asked: ${JSON.stringify(asked)}`)
    const port = String(sites['page']?.port)
    expect(await until(view, '#status', 'serves on')).toBe(`The program serves on port ${port}.`)
    const heading = async (): Promise<string> => await view.evaluate(async () => {
      const frame = document.querySelector('#show webview') as unknown as { executeJavaScript: (code: string) => Promise<string> } | null
      return frame === null ? '' : await frame.executeJavaScript('`${document.title}: ${document.querySelector("h1")?.textContent}`')
    })
    expect(await heading()).toBe('page of the program: served by the program')
    await picture(view, 'page')
    expect(red(said).filter((text) => !text.includes('ERR_CONNECTION_REFUSED'))).toEqual([])
  }, TEST_MS)

  it('an Electron app whose main process spawns java, unchanged', async () => {
    const { view, said } = await open(siteOf('electron'))
    expect(await until(view, '#output', 'What is your name? ')).toContain('What is your name? ')
    for (const [line, answer] of [['Ada', 'Hello, Ada, 3 letters.'], ['bye', 'ended with 3']] as const) {
      await view.fill('#line', line)
      await view.press('#line', 'Enter')
      expect(await until(view, '#output', answer)).toContain(answer)
    }
    expect(red(said)).toEqual([])
  }, TEST_MS)

  it.skipIf(sites['window'] === undefined)('a jar with a window: it is drawn, pressed with the mouse and closed', async () => {
    const { view, said } = await open(siteOf('window'))
    expect(await until(view, '#output', 'shown')).toContain('shown')
    const canvas = view.locator('#show canvas').first()
    await canvas.waitFor({ timeout: 30_000 })
    const box = await canvas.boundingBox()
    if (box === null) throw new Error('the window has no place')
    for (const times of [1, 2]) {
      await view.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      expect(await until(view, '#output', `pressed ${String(times)} times`, 30_000)).toContain(`pressed ${String(times)} times`)
    }
    await picture(view, 'window')
    await view.click('#show .orv-close')
    expect(await until(view, '#status', 'ended', 30_000)).toBe('Java ended.')
    expect(await shown(view, '#output')).toMatch(/closed\n$/)
    expect(red(said)).toEqual([])
  }, TEST_MS)

  it('the compiler of hot methods, deep recursion, a full heap and an exception', async () => {
    const { view, said } = await open(siteOf('code'))
    await until(view, '#ready', 'Ready')
    const sum = (state: Run): string => state.out.split('\n')[0] ?? ''
    const took = (state: Run): number => Number(/took (\d+) ms/.exec(state.out)?.[1])
    const compiled = await run(view, 'compiled', ['compute', '40'])
    const interpreted = await run(view, 'interpreted', ['compute', '40'], { vm: ['-XX:-UseWasmJIT'] })
    console.log(`compute: ${String(took(compiled))} ms compiled, ${String(took(interpreted))} ms interpreted; first ${JSON.stringify(compiled)}`)
    expect(compiled).toMatchObject({ code: 0, err: '' })
    expect(interpreted).toMatchObject({ code: 0, err: '' })
    expect(sum(compiled)).toBe(sum(interpreted))
    expect(took(compiled)).toBeLessThan(took(interpreted) / 2)
    for (const vm of [[], ['-XX:-UseWasmJIT']]) {
      expect(await run(view, `deep ${vm.join()}`, ['deep'], { vm })).toMatchObject({ code: 0, err: '', out: `${'caught java.lang.StackOverflowError\n'.repeat(3)}and goes on\n` })
    }
    const deeper = await run(view, 'deeper', ['deeper'], { how: 'spawn' })
    expect(deeper.code).toBe(1)
    expect(deeper.err).toMatch(/^Exception in thread "main" java\.lang\.StackOverflowError\n\tat Main\.down\(Main\.java:\d+\)/)
    expect(await run(view, 'fill', ['fill'], { vm: ['-Xmx64m'] })).toMatchObject({ code: 0, out: 'caught java.lang.OutOfMemoryError: Java heap space\n' })
    expect(await run(view, 'fail', ['fail'], { how: 'spawn' })).toMatchObject({ code: 1, err: expect.stringMatching(/^Exception in thread "main" java\.lang\.IllegalStateException: on purpose\n\tat Main\.main\(Main\.java:\d+\)\n$/) })
    expect(await run(view, 'end', ['end', '4'])).toMatchObject({ code: 4, out: 'ending by itself\n' })
    expect(red(said)).toEqual([])
  }, TEST_MS * 2)

  it.skipIf(process.env['ORIVON_JVM_MEASURE'] === undefined)('what a visit costs, printed for a person', async () => {
    const folder = siteOf('code')
    const tab = async (view: Page): Promise<number> => {
      const url = view.url()
      return await app.evaluate(({ app: electronApp, webContents }, url) => {
        const pid = webContents.getAllWebContents().find((one) => one.getURL() === url)?.getOSProcessId()
        return Math.round((electronApp.getAppMetrics().find((one) => one.pid === pid)?.memory.workingSetSize ?? 0) / 1024)
      }, url)
    }
    const visits: Array<Record<string, unknown>> = []
    const visit3 = async (view: Page, what: string): Promise<void> => {
      await until(view, '#ready', 'Ready')
      const before = await tab(view)
      for (const start of [1, 2, 3]) {
        const name = `${what} ${String(start)}`
        const state = await run(view, name, ['hello'])
        visits.push({ what, start, 'first line, ms': Math.round(state.first ?? 0), 'ended, ms': Math.round(state.ended ?? 0), 'tab before, MB': before, 'tab after, MB': await tab(view), out: state.out.trim() })
      }
      await view.evaluate(() => { (globalThis as unknown as { run: (...a: unknown[]) => void }).run('waiting', 'java', 'site', [], ['talk']) })
      await waitFor(async () => (await view.evaluate(() => (globalThis as unknown as { stateOf: (name: string) => Run }).stateOf('waiting'))).out !== '', JAVA_MS)
      visits.push({ what, start: 'one waiting', 'tab after, MB': await tab(view) })
    }
    const { view } = await open(folder)
    await visit3(view, 'first visit')
    await view.reload()
    await visit3(view, 'loaded again')
    const installed = 'https://java-code.orivon.test'
    expect(await installFolder(app, installed, folder)).toMatchObject({ pinned: true, registered: true, granted: true })
    await visit3(await visit(app, chrome, `${installed}/`), 'installed')
    console.table(visits)
  }, TEST_MS * 2)

  const JAVA = 'orivon-plugins/orivon-jvm-wasm'
  /** The site `console` with `vmArgs` as the options its Java starts with. */
  const withOptions = (vmArgs: string[]): string => altered('console', (folder) => {
    const file = join(folder, JAVA, 'site.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')) as object, vmArgs }))
  })
  it('a heap larger than a program can have: Java starts with the most there can be and says so', async () => {
    const { view, said } = await open(withOptions(['-Xmx3900m']))
    const output = await until(view, '#output', 'What is your name? ')
    expect(output).toMatch(/warning: -Xmx3900m is more than a WebAssembly program can have in one piece: the heap gets 1900 MB/)
    expect(output).toContain('What is your name? ')
    expect(await shown(view, '#status')).toBe('Java is running.')
    expect(red(said)).toEqual([])
  }, TEST_MS)

  const FAULTS: ReadonlyArray<{ readonly what: string, readonly folder: () => string, readonly says: RegExp }> = [
    { what: 'a jar with no main class', folder: () => siteOf('broken'), says: /^Java ended with code 1\.\nno main manifest attribute, in nomain\.jar/ },
    {
      what: 'a manifest that does not ask to be isolated',
      folder: () => altered('console', (folder) => {
        const file = join(folder, '.well-known/orivon.json')
        const { crossOriginIsolated, ...manifest } = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
        writeFileSync(file, JSON.stringify(manifest))
      }),
      says: /^Java could not be started: .*"crossOriginIsolated": true/
    },
    {
      what: 'a file that is not the one listed',
      folder: () => altered('console', (folder) => { writeFileSync(join(folder, JAVA, 'jdk/release'), 'another file\n') }),
      says: /^Java could not be started: .*\/release is not the file asked for: its SHA-256 differs/
    },
    {
      what: 'a packed file that is damaged',
      // Java with its windows is large enough to be packed.
      folder: () => altered('window', (folder) => {
        const file = join(folder, JAVA, 'jdk/lib/modules.gz')
        const bytes = readFileSync(file)
        writeFileSync(file, bytes.subarray(0, bytes.length >> 1))
      }),
      says: /^Java could not be started: .*\/lib\/modules could not be read: it could not be unpacked, so it is damaged or did not arrive whole/
    },
    {
      what: 'a heap that begins larger than it may grow',
      folder: () => withOptions(['-Xms1g', '-Xmx512m']),
      says: /^Java ended with code 1\.\n[\s\S]*heap/i
    }
  ]
  it.each(FAULTS)('says what happened in the page: $what', async ({ folder, says }) => {
    const { view } = await open(folder())
    const status = await until(view, '#status', /ended|could not/)
    console.log(`says: ${JSON.stringify(status)}`)
    expect(status).toMatch(says)
    await picture(view, says.source.replace(/\W+/g, '-').slice(0, 60))
    expect(await view.evaluate(() => document.querySelector('#status')?.className)).toBe('failed')
  }, TEST_MS)
})
