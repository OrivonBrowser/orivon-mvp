/**
 * How fast datagrams go between a page and this computer, in a real tab. Linux only; needs the end-to-end build (`node scripts/build/build-e2e.mjs`).
 * Usage: node scripts/run/run-headless.mjs node scripts/qa/udp-speed-probe.mjs [--runs N] [--only <kind>,...] [--mb N] [--profile <folder>] [--out <file>]
 *          [--plugin <checkout of orivon-bare-wasm> --build <checkout that built bare.wasm> --program <name>=<bare.wasm>... --native <bare> --native-modules <folder with udx-native>]
 *
 * The kinds: `send` (a page's datagrams of 1,200 bytes to a socket of this program), `hear` (this program's to the page, which says how many came: at most
 * WINDOW are on the way), `flood` (this program sends as fast as the system takes, whatever comes), and with `--program` one UDX stream between two Bare workers:
 * `native-tab`, `tab-native`, `tab-tab` (two tabs). The runs of all kinds and programs are taken in turn, so a slow minute falls on all of them.
 * Each run also gives the longest wait between two tasks (a 5 ms timer's) of the page, of the browser's own window and of the main process.
 * `--profile` writes, for each kind, a CPU profile of the main process and one trace of every other thread; read those runs' profiles, not their speeds.
 */
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import esbuild from 'esbuild'
import { isInvokedDirectly } from '../lib/cli.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const WORKER = join(ROOT, 'test/app-behaviours/bare-worker/worker.js')
const SIZE = 1200
/** Datagrams on the way in `hear`: under the page's own window, so that none is dropped for it. */
const WINDOW = 192
const RAW_COUNT = 60_000
const FLOOD_MS = 2_000
const PORTS = [40011, 40012, 40013]
const RAW = ['send', 'hear', 'flood']
const UDX = ['native-tab', 'tab-native', 'tab-tab']
const TITLE = 'udp speed'

/** @param {number[]} list */
export function middle (list) {
  const sorted = [...list].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[half] ?? 0 : ((sorted[half - 1] ?? 0) + (sorted[half] ?? 0)) / 2
}

/** The datagrams the system itself threw away at each local UDP port, from the text of `/proc/net/udp`. @param {string} table @returns {Map<number, number>} */
export function dropsByPort (table) {
  const drops = new Map()
  for (const line of table.trim().split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/)
    drops.set(Number.parseInt((fields[1] ?? '').split(':')[1] ?? '', 16), Number(fields[12]))
  }
  return drops
}

/** @param {string[]} argv */
export function parseArgs (argv) {
  const options = { runs: 5, mb: 100, only: /** @type {string[] | undefined} */ (undefined), profile: '', out: 'qa-artifacts/udp-speed.json', plugin: '', build: '', native: '', nativeModules: '', programs: /** @type {Record<string, string>} */ ({}) }
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i], argv[i + 1]]
    if (value === undefined) throw new Error(`${String(name)} needs a value`)
    if (name === '--runs') options.runs = Number(value)
    else if (name === '--mb') options.mb = Number(value)
    else if (name === '--only') options.only = value.split(',')
    else if (name === '--profile') options.profile = value
    else if (name === '--out') options.out = value
    else if (name === '--plugin') options.plugin = value
    else if (name === '--build') options.build = value
    else if (name === '--native') options.native = value
    else if (name === '--native-modules') options.nativeModules = value
    else if (name === '--program') { const at = value.indexOf('='); options.programs[value.slice(0, at)] = value.slice(at + 1) } else throw new Error(`unknown: ${String(name)}`)
  }
  return options
}

/** The tests' own TypeScript helpers as a module Node can load. */
async function helpers () {
  const outfile = join(ROOT, 'qa-artifacts/udp-speed/helpers.mjs')
  await esbuild.build({
    entryPoints: [join(ROOT, 'scripts/qa/udp-speed/helpers.ts')],
    bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile, packages: 'external',
    alias: { 'orivon-shim/tests/support/shim-esbuild-plugin.js': join(ROOT, 'scripts/qa/udp-speed/shim-plugin.mjs') }, logLevel: 'silent'
  })
  try {
    return await import(pathToFileURL(outfile).href)
  } finally {
    rmSync(dirname(outfile), { recursive: true, force: true })
  }
}

const delay = (/** @type {number} */ ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

async function plainSocket (/** @type {number} */ port) {
  const socket = createSocket('udp4')
  socket.bind(port, '127.0.0.1')
  await once(socket, 'listening')
  socket.setRecvBufferSize(4 << 20)
  return socket
}

function numbered (/** @type {number} */ number) {
  const data = Buffer.alloc(SIZE)
  data.writeUInt32BE(number, 0)
  return data
}

const WATCH = `(() => { const now = () => performance.now(); let last = now(), gap = 0; const timer = setInterval(() => { const at = now(); gap = Math.max(gap, at - last); last = at }, 5); globalThis.__gap = () => { clearInterval(timer); return Math.max(gap, now() - last) } })()`

async function main () {
  const options = parseArgs(process.argv.slice(2))
  const { launchElectron, closeElectron } = await import('../../test/support/launch-electron.mjs')
  const { findChrome, HERMETIC_RESOLVER, waitFor } = await import('../../test/support/smoke-helpers.mjs')
  const { bundleForApp, navigateToFixture, serveApp, siteFiles, waitForPageGlobal } = await helpers()
  const entry = join(ROOT, 'scripts/qa/udp-speed/page.ts')
  const names = Object.keys(options.programs)
  const wanted = (/** @type {string} */ kind) => options.only === undefined || options.only.includes(kind)
  /** @type {Array<{ kind: string, program: string }>} */
  const cases = [...RAW.filter(wanted).map((kind) => ({ kind, program: names[0] ?? 'none' })), ...UDX.filter(wanted).flatMap((kind) => names.map((program) => ({ kind, program })))]
  if (options.nativeModules !== '') {
    copyFileSync(WORKER, join(options.nativeModules, 'worker.js'))
    copyFileSync(join(ROOT, 'scripts/qa/udp-speed/native.js'), join(options.nativeModules, 'native.js'))
  }

  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const origins = new Map()
  const results = []
  /** @type {import('node:child_process').ChildProcess | undefined} */
  let peer
  try {
    const chrome = findChrome(app)
    const html = `<!doctype html><html><head><title>${TITLE}</title><script src="/app.js"></script></head><body><h1>${TITLE}</h1></body></html>`
    for (const name of names.length === 0 ? ['none'] : names) {
      const origin = `https://udp-speed-${name}.orivon.test`
      const wasm = options.programs[name]
      const noWorker = { replace: { 'bare-sidecar': join(ROOT, 'scripts/qa/udp-speed/no-sidecar.js') } }
      const site = wasm === undefined ? { '/app.js': await bundleForApp(entry, 'iife', noWorker) } : await siteFiles({ plugin: options.plugin, build: options.build, wasm }, WORKER, entry)
      const ports = PORTS.map(String)
      const sends = ports.map((port) => `127.0.0.1:${port}`)
      const manifest = {
        orivonApiVersion: 0, id: `app.orivon.udp-speed-${name}`, name: `udp speed ${name}`, version: '1.0.0', entry: 'index.html',
        assets: Object.keys(site).map((path) => path.slice(1)), crossOriginIsolated: true,
        capabilities: { fs: { quotaBytes: 64 << 20 }, net: { udp: { bind: { local: ports }, send: sends } } }
      }
      const served = await serveApp(app, origin, manifest, 'fs', { '/index.html': new TextEncoder().encode(html), ...site }, [], [{ capability: 'udp.bind.local', patterns: ports }, { capability: 'udp.send', patterns: sends }])
      if (!served.granted || !served.registered) throw new Error(`the site was not served: ${JSON.stringify(served)}`)
      origins.set(name, origin)
    }

    const call = async (/** @type {import('playwright').Page} */ view, /** @type {string} */ name, /** @type {unknown[]} */ ...args) => await view.evaluate(async ([member, given]) => await /** @type {any} */ (globalThis).bareE2e[/** @type {string} */ (member)](.../** @type {unknown[]} */ (given)), /** @type {const} */ ([name, args]))
    const drops = () => dropsByPort(readFileSync('/proc/net/udp', 'utf8'))

    const raw = {
      send: async (/** @type {import('playwright').Page} */ view) => {
        const socket = await plainSocket(40013)
        let [count, late, next, first, last] = [0, 0, 0, 0, 0]
        socket.on('message', (data) => {
          last = performance.now()
          if (count++ === 0) first = last
          const number = data.readUInt32BE(0)
          if (number < next) late++
          next = number + 1
        })
        const said = await call(view, 'rawSend', 40011, 40013, RAW_COUNT, SIZE)
        const system = drops().get(40013) ?? 0
        socket.close()
        return { speed: count * SIZE / 1e3 / (last - first), perSecond: count / (last - first) * 1000, sent: RAW_COUNT, came: count, late, refused: said.refused, system }
      },
      hear: async (/** @type {import('playwright').Page} */ view) => {
        const socket = await plainSocket(40013)
        await call(view, 'rawHear', 40011, 40013)
        let [sent, told, moved] = [0, 0, performance.now()]
        const more = () => { while (sent < RAW_COUNT && sent - told < WINDOW) socket.send(numbered(sent++), 40011, '127.0.0.1') }
        socket.on('message', (data) => { told = Math.max(told, data.readUInt32BE(0)); moved = performance.now(); more() })
        more()
        // What was lost is given up after a pause, or the window would stay full for good.
        let lost = 0
        while (told + lost < RAW_COUNT) {
          await delay(20)
          if (performance.now() - moved > 500) { lost = sent - told; if (sent >= RAW_COUNT) break; throw new Error(`stuck after ${sent}: ${lost} lost`) }
        }
        const system = drops().get(40011) ?? 0
        const said = await call(view, 'rawHeard')
        socket.close()
        return { speed: said.bytes / 1e3 / said.ms, perSecond: said.count / said.ms * 1000, sent, came: said.count, late: said.late, dropped: said.dropped, system }
      },
      flood: async (/** @type {import('playwright').Page} */ view) => {
        const socket = await plainSocket(40013)
        socket.on('message', () => {})
        await call(view, 'rawHear', 40011, 40013)
        let sent = 0
        const until = performance.now() + FLOOD_MS
        await Promise.all(Array.from({ length: 64 }, async () => {
          while (performance.now() < until) await new Promise((resolve) => { socket.send(numbered(sent++), 40011, '127.0.0.1', resolve) })
        }))
        await delay(500)
        const system = drops().get(40011) ?? 0
        const said = await call(view, 'rawHeard')
        socket.close()
        return { speed: said.bytes / 1e3 / said.ms, perSecond: said.count / said.ms * 1000, sent, came: said.count, late: said.late, dropped: said.dropped, system }
      }
    }

    /** One side of a UDX stream under the native Bare; resolves with a reader of its lines. */
    const native = async (/** @type {string[]} */ ...args) => {
      const child = peer = spawn('prlimit', ['--core=1:1', options.native, join(options.nativeModules, 'native.js'), 'udx', ...args], { stdio: ['ignore', 'pipe', 'inherit'] })
      /** @type {string[]} */
      const lines = []
      let held = ''
      child.stdout.on('data', (text) => { held += String(text); const parts = held.split('\n'); held = parts.pop() ?? ''; lines.push(...parts); child.emit('line') })
      return async () => { while (lines.length === 0) await Promise.race([once(child, 'line'), once(child, 'exit').then(() => { throw new Error('the native side ended') })]); return JSON.parse(lines.shift() ?? '') }
    }

    const udx = async (/** @type {import('playwright').Page} */ view, /** @type {string} */ kind) => {
      const size = options.mb * 1e6
      const [server, client] = [40011, 40012]
      let received
      if (kind === 'tab-native') {
        const next = await native('server', String(server), String(client), String(size))
        await next()
        await call(view, 'udxStart', 'client', client, server, size)
        received = await next()
        await call(view, 'udxKill', 'client')
      } else {
        const first = await call(view, 'udxStart', 'server', server, client, size)
        if (first.listening !== true) throw new Error(JSON.stringify(first))
        if (kind === 'native-tab') await native('client', String(client), String(server), String(size))
        else {
          const url = `${new URL(view.url()).origin}/?other`
          await view.evaluate((at) => { window.open(at, '_blank') }, url)
          if (!await waitFor(() => app.windows().some((/** @type {import('playwright').Page} */ tab) => tab.url() === url), 30_000)) throw new Error('no second tab')
          const other = app.windows().find((/** @type {import('playwright').Page} */ tab) => tab.url() === url)
          await waitForPageGlobal(other, 'bareE2e')
          await call(other, 'udxStart', 'client', client, server, size)
          received = await call(view, 'udxNext', 'server')
          await call(other, 'udxKill', 'client')
          await other.evaluate(() => { window.close() }).catch(() => {})
        }
        received ??= await call(view, 'udxNext', 'server')
        await call(view, 'udxKill', 'server')
      }
      peer?.kill('SIGKILL')
      peer = undefined
      if (received.received !== size || received.bad !== 0) throw new Error(JSON.stringify(received))
      return { speed: options.mb / (received.ms / 1000) }
    }

    for (let run = 1; run <= options.runs; run++) {
      for (const { kind, program } of cases) {
        const view = await navigateToFixture(app, `${origins.get(program)}/`, TITLE)
        await waitForPageGlobal(view, 'bareE2e')
        await delay(1_000)
        if (options.profile !== '') {
          await app.evaluate(async ({ contentTracing }) => {
            const { Session } = process.getBuiltinModule('node:inspector/promises')
            const session = /** @type {any} */ (globalThis).__session = new Session()
            session.connect()
            await session.post('Profiler.enable')
            await session.post('Profiler.setSamplingInterval', { interval: 200 })
            await contentTracing.startRecording({ recording_mode: 'record-until-full', trace_buffer_size_in_kb: 400_000, included_categories: ['disabled-by-default-v8.cpu_profiler', '__metadata'], excluded_categories: ['*'] })
            await session.post('Profiler.start')
          })
        }
        await Promise.all([view.evaluate(WATCH), chrome.evaluate(WATCH), app.evaluate((_electron, code) => { (0, eval)(code) }, WATCH)])
        const got = kind === 'send' || kind === 'hear' || kind === 'flood' ? await raw[kind](view) : await udx(view, kind)
        const [pageGap, shellGap, mainGap] = await Promise.all([view.evaluate('__gap()'), chrome.evaluate('__gap()'), app.evaluate(() => /** @type {any} */ (globalThis).__gap())])
        if (options.profile !== '') {
          mkdirSync(options.profile, { recursive: true })
          const name = join(ROOT, options.profile, `${kind}-${program}`)
          writeFileSync(`${name}-main.cpuprofile`, await app.evaluate(async ({ contentTracing }, path) => {
            const { profile } = await /** @type {any} */ (globalThis).__session.post('Profiler.stop')
            await contentTracing.stopRecording(path)
            return JSON.stringify(profile)
          }, `${name}-trace.json`))
        }
        const gaps = { page: Math.round(Number(pageGap)), shell: Math.round(Number(shellGap)), main: Math.round(Number(mainGap)) }
        const result = { kind, program, run, ...got, gaps }
        results.push(result)
        console.log(JSON.stringify(result, (_key, value) => typeof value === 'number' ? Math.round(value * 10) / 10 : value))
      }
    }
  } finally {
    peer?.kill('SIGKILL')
    await closeElectron(app)
  }
  console.log('\n| MB/s, middle (lowest to highest) | datagrams a second | longest gap, ms: page, shell, main |')
  for (const { kind, program } of cases) {
    const of = results.filter((result) => result.kind === kind && result.program === program)
    const speeds = of.map(({ speed }) => speed)
    const each = of.map((result) => 'perSecond' in result ? result.perSecond : NaN)
    const gap = (/** @type {'page' | 'shell' | 'main'} */ who) => Math.max(...of.map(({ gaps }) => gaps[who]))
    console.log(`${kind}${UDX.includes(kind) ? ` ${program}` : ''}: ${middle(speeds).toFixed(1)} (${Math.min(...speeds).toFixed(1)} to ${Math.max(...speeds).toFixed(1)}) | ${RAW.includes(kind) ? Math.round(middle(each)) : ''} | ${gap('page')}, ${gap('shell')}, ${gap('main')}`)
  }
  mkdirSync(dirname(join(ROOT, options.out)), { recursive: true })
  writeFileSync(join(ROOT, options.out), JSON.stringify(results, null, 2))
}

if (isInvokedDirectly(import.meta.url)) await main()
