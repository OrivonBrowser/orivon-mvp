/**
 * Records what a page sees in real Chromium, for test/page/e2e-chromium-parity.test.ts to hold Orivon against: the
 * Chrome for Testing build of the Chromium major the installed Electron has, downloaded into the user's cache folder.
 * Its download from Google's storage is the one time anything here contacts Google. Linux only, where the reference
 * is recorded.
 *
 * Usage: node scripts/qa/record-chromium-reference.mjs [--chrome <binary>]
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { factsOf, referenceText } from '../../test/support/chromium-parity/facts.mjs'
import { PARITY_HOST, PARITY_LANGUAGE_ENV, startParityServer } from '../../test/support/chromium-parity/server.mjs'
import { selfSigned } from '../../test/support/self-signed.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const REFERENCE = join(ROOT, 'test/support/chromium-parity/reference.json')
const INDEX = 'https://googlechromelabs.github.io/chrome-for-testing/latest-versions-per-milestone-with-downloads.json'
const TIMEOUT_MS = 90_000

/** The Chromium of the installed Electron, read from the binary itself. */
function electronChromium () {
  const electron = createRequire(import.meta.url)('electron')
  return execFileSync(electron, ['-p', 'process.versions.chrome'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' }).trim()
}

async function download (major) {
  const index = await (await fetch(INDEX)).json()
  const milestone = index.milestones[major]
  const url = milestone?.downloads.chrome.find((one) => one.platform === 'linux64')?.url
  if (url === undefined) throw new Error(`Chrome for Testing has no linux64 build of Chromium ${major}`)
  const dir = join(homedir(), '.cache', 'orivon-chromium-reference', milestone.version)
  const binary = join(dir, 'chrome-linux64', 'chrome')
  if (existsSync(binary)) return binary
  mkdirSync(dir, { recursive: true })
  const zip = join(dir, 'chrome.zip')
  console.log(`downloading ${url}`)
  writeFileSync(zip, Buffer.from(await (await fetch(url)).arrayBuffer()))
  execFileSync('unzip', ['-q', '-o', zip, '-d', dir])
  rmSync(zip)
  return binary
}

async function record (chrome) {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-chromium-reference-'))
  const { cert, key, spki } = selfSigned(dir, [PARITY_HOST])
  const server = await startParityServer({ cert, key })
  const args = ['--no-sandbox', '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--mute-audio', `--user-data-dir=${join(dir, 'profile')}`, ...server.args(spki), server.address]
  const browser = spawn(process.execPath, [join(ROOT, 'scripts/run/run-headless.mjs'), chrome, ...args], { env: { ...process.env, ...PARITY_LANGUAGE_ENV }, stdio: 'ignore', detached: true })
  let timer
  try {
    return await Promise.race([server.result, new Promise((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the page never answered')) }, TIMEOUT_MS) })])
  } finally {
    clearTimeout(timer)
    try { process.kill(-browser.pid, 'SIGKILL') } catch {}
    await server.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

if (process.platform !== 'linux') throw new Error('the reference is recorded on Linux')
const major = electronChromium().split('.')[0]
const named = process.argv.indexOf('--chrome')
const chrome = named === -1 ? await download(major) : process.argv[named + 1]
const version = /\d+(\.\d+){3}/.exec(execFileSync(chrome, ['--version'], { encoding: 'utf8' }))?.[0] ?? ''
if (version.split('.')[0] !== major) throw new Error(`${chrome} is Chromium ${version}, and Electron has ${major}`)
writeFileSync(REFERENCE, referenceText(version, factsOf(await record(chrome))))
console.log(`recorded Chromium ${version} in ${REFERENCE}`)
