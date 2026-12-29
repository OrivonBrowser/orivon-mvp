/**
 * Proves that an installed, packaged Orivon replaces itself with a newer package: it signs a list for the newer
 * package with a throwaway key, serves both on 127.0.0.1 as `latest.orivonstack.eth`'s folder, starts the installed
 * copy, waits until the update is ready, closes it, and passes once a start of the installed copy reports the newer
 * version. It changes the installed copy, so it is run on a runner's or a throwaway install.
 *
 * Usage: node scripts/run/run-headless.mjs node scripts/release/update-packaged.mjs <installed executable>
 *          --package <newer package> --key <private-key.pem>
 *
 * The installed copy is a package of the test build (scripts/build/build-e2e.mjs): only that one reads
 * ORIVON_TEST_UPDATE_NAME_URL and trusts ORIVON_TEST_UPDATE_KEY. The newer package keeps the file name
 * electron-builder gave it, which holds its version. The key pair is made for the run:
 * `openssl genpkey -algorithm ed25519 -out key.pem`.
 */
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createReadStream, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { MANIFEST_NAME, manifestText, SIGNATURE_NAME, signManifest } from './sign-update.mjs'
import { devToolsPort, launchPackaged, SMOKE_ENV, stop } from './smoke-packaged.mjs'

const READY_TIMEOUT_MS = 10 * 60_000
const INSTALL_TIMEOUT_MS = 10 * 60_000
const CLOSE_TIMEOUT_MS = 90_000
/** How long one start is given to print its start-up line. */
const LINE_TIMEOUT_MS = 90_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function parseArgs (argv) {
  const options = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--package' || argv[i] === '--key') options[argv[i].slice(2)] = argv[++i]
    else rest.push(argv[i])
  }
  return rest.length === 1 && options.package !== undefined && options.key !== undefined
    ? { executable: rest[0], ...options }
    : undefined
}

export function versionOf (fileName) {
  const found = /(?:^|[-_])(\d+\.\d+\.\d+)[-_]/.exec(basename(fileName))
  if (found === null) throw new Error(`${basename(fileName)} holds no version`)
  return found[1]
}

/** The list, its signature and the public key of a throwaway pair, for one package. */
export function signedFolder (packagePath, privatePem) {
  const name = basename(packagePath)
  const publicPem = createPublicKey(createPrivateKey(privatePem)).export({ type: 'spki', format: 'pem' }).toString()
  const sha256 = createHash('sha256').update(readFileSync(packagePath)).digest('hex')
  const list = manifestText(versionOf(name), [{ name, size: statSync(packagePath).size, sha256 }])
  return { name, list, signature: signManifest(list, privatePem, [publicPem]), publicPem }
}

/** Serves the list, the signature and the package, as the folder the name opens holds them. */
export function serve (folder, packagePath) {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname.slice(1)
    if (path === MANIFEST_NAME) response.end(folder.list)
    else if (path === SIGNATURE_NAME) response.end(folder.signature)
    else if (path === folder.name) {
      response.writeHead(200, { 'content-length': statSync(packagePath).size, 'content-type': 'application/octet-stream' })
      createReadStream(packagePath).pipe(response)
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => { resolve({ server, url: `http://127.0.0.1:${server.address().port}` }) })
  })
}

/** The app versions of the start-up lines in a log. */
export function startedVersions (log) {
  return [...log.matchAll(/\[orivon\]\[startup\] (\{.*\})/g)].flatMap((match) => {
    try { return [String(JSON.parse(match[1]).app)] } catch { return [] }
  })
}

/** The processes of the browser that say they live, from the shared folder's records. */
export function runningPids (profile, alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }) {
  let names = []
  try { names = readdirSync(join(profile, 'updates', 'in-use')) } catch {}
  return names.map((name) => Number.parseInt(name, 10)).filter((pid) => Number.isInteger(pid) && alive(pid))
}

/** Asks the browser to close the way a person's system does, so that it installs as it goes. */
export function closeRunning (pids, platform = process.platform, run = spawnSync) {
  for (const pid of pids) {
    // No /F: taskkill then sends the windows a close, and the browser quits through will-quit.
    if (platform === 'win32') run('taskkill', ['/pid', String(pid)], { stdio: 'ignore' })
    else try { process.kill(pid, 'SIGTERM') } catch {}
  }
}

/** Closes the browser as a person's Quit does. A signal is not that: it reads as the system ending the session, and an installer is then left for the next start. */
export async function quitByHand (port, connect = (url) => new WebSocket(url)) {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
  await new Promise((resolve, reject) => {
    const socket = connect(webSocketDebuggerUrl)
    let asked = false
    socket.onopen = () => { asked = true; socket.send(JSON.stringify({ id: 1, method: 'Browser.close' })) }
    // Once asked, the browser may answer, hang up or be gone in the middle of a word: each is it closing.
    socket.onmessage = socket.onclose = () => { resolve() }
    socket.onerror = () => { if (asked) resolve(); else reject(new Error('the browser took no request to close')) }
  })
}

const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return undefined } }

/** Why the close did not install the update, or undefined when it did: read before any other start, which would install it too. */
export function notInstalledByClose (updates) {
  const ready = json(join(updates, 'ready.json'))
  if (ready === undefined) return 'the update that was ready is gone'
  if (ready.attempts !== 1) return `closing started ${String(ready.attempts)} installs, not one`
  if (ready.kind !== 'deb') return undefined
  const code = read(join(updates, 'helper-exit')).trim()
  return code === '0' ? undefined : `the root helper ended with ${code === '' ? 'no answer' : code}`
}

async function until (what, timeoutMs, check) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = await check()
    if (found !== undefined) return found
    await sleep(1000)
  }
  throw new Error(`no ${what} within ${String(timeoutMs / 1000)} s`)
}

const read = (path) => { try { return readFileSync(path, 'utf8') } catch { return '' } }

async function prove ({ executable, package: packagePath, key }) {
  const version = versionOf(packagePath)
  const folder = signedFolder(packagePath, readFileSync(key, 'utf8'))
  const { server, url } = await serve(folder, packagePath)
  const profile = mkdtempSync(join(tmpdir(), 'orivon-update-'))
  const env = { ...SMOKE_ENV, ORIVON_TEST_UPDATE_NAME_URL: url, ORIVON_TEST_UPDATE_KEY: folder.publicPem }
  // The smoke's environment switches the update check off.
  env.ORIVON_UPDATE_CHECK = ''
  const printed = []
  const start = () => {
    const launched = launchPackaged(executable, { profile, env })
    printed.push(launched.output)
    return launched
  }
  const everything = () => `${printed.map((output) => output()).join('\n')}\n${read(join(profile, 'logs', 'current.log'))}`
  const children = []
  try {
    const first = start()
    children.push(first.child)
    await until('update ready to install', READY_TIMEOUT_MS, () => read(join(profile, 'updates', 'ready.json')).includes(`"${version}"`) ? true : undefined)
    console.log(`[update-packaged] ${version} is ready; closing`)
    await quitByHand(devToolsPort(first.output()))
    await until('end of the first run', CLOSE_TIMEOUT_MS, () => runningPids(profile).length === 0 ? true : undefined)
    const updates = join(profile, 'updates')
    if (json(join(updates, 'ready.json'))?.kind === 'deb') await until('answer of the root helper', INSTALL_TIMEOUT_MS, () => read(join(updates, 'helper-exit')).trim() === '' ? undefined : true)
    const why = notInstalledByClose(updates)
    if (why !== undefined) throw new Error(why)
    console.log('[update-packaged] the close installed it')

    await until(`start of ${version}`, INSTALL_TIMEOUT_MS, async () => {
      const launched = start()
      children.push(launched.child)
      const deadline = Date.now() + LINE_TIMEOUT_MS
      while (Date.now() < deadline) {
        if (startedVersions(everything()).includes(version)) return true
        // Gone without a line: it stepped aside for an installer, or installed and started again.
        if (launched.child.exitCode !== null && runningPids(profile).length === 0) break
        await sleep(1000)
      }
      closeRunning(runningPids(profile))
      await stop(launched.child)
      return undefined
    })
    console.log(`[update-packaged] the installed copy starts as ${version}`)
    return true
  } catch (error) {
    console.error(`[update-packaged] ${error.message}\n--- app output ---\n${everything().split('\n').slice(-120).join('\n')}`)
    return false
  } finally {
    closeRunning(runningPids(profile))
    for (const child of children) await stop(child)
    server.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  }
}

if (isInvokedDirectly(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2))
  if (args === undefined) {
    console.error('usage: node scripts/release/update-packaged.mjs <installed executable> --package <newer package> --key <private-key.pem>')
    process.exit(1)
  }
  process.exit(await prove(args) ? 0 : 1)
}
