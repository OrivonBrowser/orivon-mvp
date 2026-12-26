// Bundled against the shim by ../e2e-jvm-jar.test.ts into the page of its fixture app: starts Java as a site that ships it does
// (its program, the files it reads and the jar, each by its hash), and hands out what it prints while it runs. The page's own
// part is an ordinary Node app's: `child_process` and `http`.

import { spawn } from 'child_process'
import { mkdir, rm, writeFile } from 'fs/promises'
import http from 'http'

/** Where the shim has the site's files: a program sees what stands below it at `/`. */
const APP_FILES = '/orivon/app'
const DIST = '/orivon-plugins/orivon-jvm-wasm/'

interface ServedFile { readonly path: string, readonly url: string, readonly sha256: string }
/** `jdk.json` of a built Java: urls are relative to the folder it is in, and paths are a program's. A file marked `gzip` is packed, and its hash is of what it unpacks to. */
interface Jdk { readonly home: string, readonly program: { readonly url: string, readonly sha256: string }, readonly files: ReadonlyArray<ServedFile & { readonly gzip?: true }> }

export interface JavaState { readonly out: string, readonly err: string, readonly ended: boolean, readonly code: number | null, readonly signal: string | null, readonly error?: string }

const running = new Map<string, { state: JavaState, child: ReturnType<typeof spawn> }>()

async function jdkOf (): Promise<Jdk> {
  const answer = await fetch(`${DIST}jdk.json`)
  if (!answer.ok) throw new Error(`jdk.json: ${String(answer.status)}`)
  return await answer.json() as Jdk
}

const unpacked = new Map<string, Promise<string>>()

/** The address of a file of the build: its own, or for a packed one that of what it holds, kept by the page. */
async function addressOf (file: { readonly url: string, readonly gzip?: true }): Promise<string> {
  const url = `${DIST}${file.url}`
  if (file.gzip !== true) return url
  const found = unpacked.get(url) ?? (async () => {
    const answer = await fetch(url)
    if (!answer.ok || answer.body === null) throw new Error(`${url}: ${String(answer.status)}`)
    return URL.createObjectURL(await new Response(answer.body.pipeThrough(new DecompressionStream('gzip'))).blob())
  })()
  unpacked.set(url, found)
  return await found
}

/**
 * Lets the programs among the files be started by a program. The shim gives a start's files no execute bit, so `bin/java`
 * would be EACCES to Java itself: an empty file of the site's own at the same path, which nobody reads, carries the bit.
 * It has it from its making: a later `chmod` stays on the disk, where no program's `exec` looks.
 */
async function markPrograms (paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    await mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true })
    await rm(path, { force: true })
    await writeFile(path, '', { mode: 0o755 })
  }
}

/** Starts Java under a name, `jar` being a file of the site a program sees at `/app.jar`. */
async function start (name: string, jar: { url: string, sha256: string }, args: readonly string[], options: readonly string[] = []): Promise<void> {
  const jdk = await jdkOf()
  const files: ServedFile[] = [
    { path: `${APP_FILES}${jdk.home}/bin/java`, url: `${DIST}${jdk.program.url}`, sha256: jdk.program.sha256 },
    ...await Promise.all(jdk.files.map(async (file) => ({ path: `${APP_FILES}${file.path}`, url: await addressOf(file), sha256: file.sha256 }))),
    { path: `${APP_FILES}/app.jar`, ...jar }
  ]
  await markPrograms(files.map(({ path }) => path).filter((path) => /\/(bin\/java|lib\/jspawnhelper)$/.test(path)))
  const child = spawn(`${DIST}${jdk.program.url}`, ['-XX:+UseSerialGC', '-Xmx512m', '-Xss1m', '-XX:-UsePerfData', ...options, '-jar', '/app.jar', ...args], {
    argv0: `${jdk.home}/bin/java`,
    cwd: APP_FILES,
    env: { JAVA_HOME: jdk.home, HOME: '/', TMPDIR: '/tmp', PWD: '/' },
    stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    inPage: { sha256: jdk.program.sha256, files }
  } as object)
  let state: JavaState = { out: '', err: '', ended: false, code: null, signal: null }
  const set = (change: Partial<JavaState>): void => {
    state = { ...state, ...change }
    running.set(name, { state, child })
  }
  set({})
  child.stdout?.setEncoding('utf8').on('data', (text: string) => { set({ out: state.out + text }) })
  child.stderr?.setEncoding('utf8').on('data', (text: string) => { set({ err: state.err + text }) })
  child.on('error', (error: Error) => { set({ error: error.message }) })
  child.on('close', (code: number | null, signal: string | null) => { set({ ended: true, code, signal }) })
}

function state (name: string): JavaState {
  const found = running.get(name)
  if (found === undefined) throw new Error(`nothing was started as ${name}`)
  return found.state
}

/** A request the page makes through the shim's `http`, as its Node code does. */
async function request (port: number, method: string, path: string, body?: string): Promise<{ status: number | undefined, type: string | undefined, text: string }> {
  return await new Promise((resolve, reject) => {
    const headers = body === undefined ? {} : { 'Content-Length': String(body.length) }
    const asked = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (answer) => {
      let text = ''
      answer.setEncoding('utf8')
      answer.on('data', (chunk: string) => { text += chunk })
      answer.on('end', () => { resolve({ status: answer.statusCode, type: answer.headers['content-type'], text }) })
    })
    asked.on('error', reject)
    asked.end(body)
  })
}

interface WebView extends HTMLElement { loadURL: (url: string) => Promise<void>, executeJavaScript: (code: string) => Promise<unknown> }

/** Shows an address in a frame of the page, and answers what stands in it. */
async function show (url: string): Promise<{ title: string, heading: string } | string> {
  const frame = document.createElement('webview') as WebView
  frame.setAttribute('src', 'about:blank')
  frame.style.cssText = 'display:block;width:600px;height:300px'
  const ready = new Promise<void>((resolve) => { frame.addEventListener('did-finish-load', () => { resolve() }, { once: true }) })
  document.body.append(frame)
  await ready
  try {
    await frame.loadURL(url)
  } catch (error) {
    return String((error as Error).message)
  }
  return JSON.parse(String(await frame.executeJavaScript('JSON.stringify({ title: document.title, heading: document.querySelector("h1")?.textContent ?? "" })'))) as { title: string, heading: string }
}

const api = { start, state, request, show, kill: (name: string): boolean => running.get(name)?.child.kill() ?? false }
export type JvmJarApi = typeof api
;(globalThis as unknown as { jvmJar: JvmJarApi }).jvmJar = api
