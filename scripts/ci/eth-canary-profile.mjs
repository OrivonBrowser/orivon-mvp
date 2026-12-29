/**
 * Opens a real `.eth` site in the built app over a profile in a state a person's computer can leave it in: written by an
 * older release, weeks old, damaged by a power cut, on a full or read-only disk, held by another program, or already in
 * use. A profile is warmed once by opening the sites in it, then each row works on its own copy.
 * .github/workflows/eth-canary.yml runs it on a GitHub runner; it needs `npm run build` first.
 *
 *   node scripts/run/run-headless.mjs node scripts/ci/eth-canary-profile.mjs [--states a,b] [--old <older executable>] [--out <folder>]
 */
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { devToolsPort, evaluate, launchPackaged, stop } from '../release/smoke-packaged.mjs'
import { PACKAGED_ENV, siteTarget } from './eth-canary-packaged.mjs'
import { OTHER_SITES, SITES } from './eth-canary-sites.mjs'

const WATCH_MS = 120_000
const POLL_MS = 1000
/** After a site shows, what is written a moment later (debounced stores, the node's cache) reaches the disk. */
const SETTLE_MS = 8_000
const AGE_MS = 21 * 86_400_000
/** A site on Swarm, for the rows that damage what the Swarm node keeps. */
const SWARM_SITE = OTHER_SITES.find((site) => site.name === 'swarm.eth')
/** A setting of the person's own, which a row that damages another file must leave as it was. */
const MARKER = 'privacy.globalPrivacyControl'

const sleep = async (ms) => await new Promise((done) => setTimeout(done, ms))
/** What an older release kept of its nodes in the profile. Today's nodes keep their files in their own page's storage and take these over once, so a row that damages or holds one starts from the older release's profile. The Swarm node's wallet is taken over only where the system has a secret store, which a Linux runner has not: there the rows show the node running without it. */
const NODE_FILES = ['ipfs-node/blocks.db', 'ipfs-node/blocks.db-journal', 'ipfs-node/blocks.db-wal', 'ipfs-node/extra-roots.pem', 'swarm-node/identity.json', 'swarm-node/swarm-node.password']
/** What an older release that ran on today's profile leaves in it: its nodes' folders and the files that hold their passwords. */
const OLDER_FILES = ['ipfs-node', 'ipfs-node-key.json', 'swarm-node', 'swarm-node-key.json']
const VERIFIER_FILES = ['verifier/checkpoint.json', 'verifier/ipfs-node-partition-salt.json', 'verifier/ipns-sequences.json', 'verifier/swarm-feed-indexes.json', 'verifier/name-schemes.json']
const HOWS = ['empty', 'half', 'noise']

/** `file` emptied, cut in half or filled with noise; one that is not there yet is left as noise of a page. */
export function damage (file, how) {
  const size = existsSync(file) ? statSync(file).size : 4096
  mkdirSync(join(file, '..'), { recursive: true })
  if (how === 'empty') writeFileSync(file, '')
  else if (how === 'half' && existsSync(file)) truncateSync(file, Math.floor(size / 2))
  else writeFileSync(file, randomBytes(Math.max(size, 64)))
}

/** Every file and folder under `root`, links left alone. */
function walk (root) {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name)
    return entry.isDirectory() ? [...walk(path), path] : entry.isFile() ? [path] : []
  })
}

/** Removes the private file systems the pages of `profile` have, where today's nodes keep their files. A profile with none is an error: the row would change nothing. */
export function dropPageStorage (profile) {
  const kept = walk(profile).filter((path) => basename(path) === 'File System')
  if (kept.length === 0) throw new Error('no page of this profile keeps files, so there is no node storage to remove')
  for (const folder of kept) rmSync(folder, { recursive: true, force: true })
}

/** Moves every time the profile holds back by `AGE_MS`: file times, the stored checkpoint and the node's own records. */
export function age (profile) {
  const checkpoint = join(profile, 'verifier', 'checkpoint.json')
  if (existsSync(checkpoint)) {
    const kept = JSON.parse(readFileSync(checkpoint, 'utf8'))
    writeFileSync(checkpoint, JSON.stringify({ ...kept, timestamp: kept.timestamp - AGE_MS / 1000 }))
  }
  const silent = join(profile, 'verifier', 'silent-beacon.json')
  if (existsSync(silent)) {
    const kept = JSON.parse(readFileSync(silent, 'utf8'))
    writeFileSync(silent, JSON.stringify({ ...kept, at: kept.at - AGE_MS }))
  }
  const database = join(profile, 'ipfs-node', 'blocks.db')
  if (existsSync(database)) {
    const script = `import sqlite3, sys
c = sqlite3.connect(sys.argv[1]); by = int(sys.argv[2])
for table, column in [('blocks','inserted_at'),('blocks','last_accessed_at'),('bad_providers','expires_at'),('provider_cache','expires_at'),('name_cache','expires_at'),('name_cache','updated_at')]:
    try: c.execute(f'update {table} set {column} = {column} - ?', (by,))
    except sqlite3.OperationalError as error: print(error)
c.commit()`
    spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-I', '-c', script, database, String(AGE_MS / 1000)], { stdio: 'inherit' })
  }
  const then = new Date(Date.now() - AGE_MS)
  for (const path of walk(profile)) utimesSync(path, then, then)
}

/** Takes every write bit from `paths` and what is under them; the returned call gives them back. */
function readOnly (paths) {
  const all = paths.filter((path) => existsSync(path)).flatMap((path) => lstatSync(path).isDirectory() ? [...walk(path), path] : [path])
  const modes = all.map((path) => [path, statSync(path).mode])
  for (const [path, mode] of modes) chmodSync(path, mode & ~0o222)
  return () => { for (const [path, mode] of modes.reverse()) chmodSync(path, mode) }
}

/** Holds `files` open with no sharing, as a scanner or a backup does, for `seconds` from when this resolves. Windows only. */
async function hold (files, seconds) {
  const open = files.filter((file) => existsSync(file)).map((file) => `[IO.File]::Open('${file}', 'Open', 'ReadWrite', 'None')`)
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$held = @(${open.join(', ')}); Write-Output held; Start-Sleep -Seconds ${String(seconds)}; $held | ForEach-Object { $_.Close() }`], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((done, failed) => { child.stdout.once('data', done); child.once('exit', () => { failed(new Error('the files could not be held')) }) })
  return () => { child.kill() }
}

const sudo = (...args) => {
  const { status, stderr } = spawnSync('sudo', args, { encoding: 'utf8' })
  if (status !== 0) throw new Error(`sudo ${args.join(' ')}: ${stderr}`)
}

/** Puts `profile` on a disk of its own with `freeMb` left. Returns the folder there and the call that unmounts it. */
function onSmallDisk (profile, freeMb) {
  const disk = mkdtempSync(join(tmpdir(), 'orivon-disk-'))
  const used = walk(profile).reduce((sum, path) => sum + (statSync(path).isFile() ? statSync(path).size + 4096 : 4096), 0)
  sudo('mount', '-t', 'tmpfs', '-o', `size=${String(Math.ceil(used / 1048576) + 64)}m,uid=${String(process.getuid())}`, 'tmpfs', disk)
  const there = join(disk, 'profile')
  cpSync(profile, there, { recursive: true })
  const filled = spawnSync('df', ['--output=avail', '-B1048576', disk], { encoding: 'utf8' }).stdout.trim().split('\n').at(-1)
  const fill = Math.max(0, Number(filled) - freeMb)
  if (fill > 0) spawnSync('dd', ['if=/dev/zero', `of=${join(disk, 'fill')}`, 'bs=1M', `count=${String(fill)}`])
  return { profile: there, undo: () => { sudo('umount', '-l', disk) } }
}

const posix = () => process.platform !== 'win32'
const linux = () => process.platform === 'linux'

/** One row: `prepare(profile)` puts the copy in its state and may return another folder to start on and an undo. */
export const STATES = [
  { id: 'warm' },
  { id: 'older-ran-since', needsOld: true, beside: OLDER_FILES },
  { id: 'older-ran-since-swarm', needsOld: true, beside: OLDER_FILES, site: SWARM_SITE },
  { id: 'aged-3-weeks', prepare: (profile) => { age(profile) } },
  { id: 'update-from-old', needsOld: true },
  { id: 'update-from-old-aged-3-weeks', needsOld: true, prepare: (profile) => { age(profile) } },
  ...HOWS.map((how) => ({ id: `verifier-files-${how}`, prepare: (profile) => { for (const file of VERIFIER_FILES) damage(join(profile, file), how) } })),
  ...NODE_FILES.flatMap((file) => HOWS.map((how) => ({ id: `${basename(file)}-${how}`, needsOld: true, ...(file.startsWith('swarm-node') ? { site: SWARM_SITE } : {}), prepare: (profile) => { damage(join(profile, file), how) } }))),
  ...HOWS.map((how) => ({ id: `settings-${how}`, loses: MARKER, prepare: (profile) => { damage(join(profile, 'settings.json'), how) } })),
  ...HOWS.map((how) => ({ id: `site-settings-${how}`, prepare: (profile) => { damage(join(profile, 'site-settings.json'), how) } })),
  { id: 'node-lock-left', needsOld: true, prepare: (profile) => { mkdirSync(join(profile, 'ipfs-node', 'blocks.db.lock'), { recursive: true }) } },
  { id: 'verifier-and-nodes-read-only', needsOld: true, when: posix, prepare: (profile) => ({ undo: readOnly(['verifier', 'ipfs-node', 'swarm-node'].map((name) => join(profile, name))) }) },
  { id: 'settings-read-only', when: posix, prepare: (profile) => ({ undo: readOnly([join(profile, 'settings.json')]) }) },
  { id: 'profile-read-only', when: posix, message: 'cannot write to the profile folder', prepare: (profile) => ({ undo: readOnly([profile]) }) },
  { id: 'files-held-20-s', needsOld: true, when: () => !posix(), prepare: async (profile) => ({ undo: await hold(['verifier/checkpoint.json', 'verifier/ipfs-node-partition-salt.json', 'ipfs-node/blocks.db', 'settings.json', 'swarm-node/identity.json'].map((name) => join(profile, name)), 20) }) },
  { id: 'disk-full-at-start', when: linux, prepare: (profile) => onSmallDisk(profile, 0) },
  { id: 'disk-full-no-database', when: linux, prepare: (profile) => { dropPageStorage(profile); return onSmallDisk(profile, 0) } },
  { id: 'disk-fills-during-load', when: linux, prepare: (profile) => onSmallDisk(profile, 2) },
  { id: 'second-start', running: true },
  { id: 'start-after-kill', killed: true }
]

export function chosenStates (list) {
  if (list === undefined) return STATES
  return list.split(',').map((id) => {
    const found = STATES.find((state) => state.id === id.trim())
    if (found === undefined) throw new Error(`no state ${id}: use ${STATES.map((state) => state.id).join(', ')}`)
    return found
  })
}

/** Lines of a run that say what Orivon made of the profile it was given. */
const SAID = /cannot be read|could not|failed|damaged|unreadable|store|full|read-only|ENOSPC|EACCES|EROFS|EPERM|EBUSY|\[ipfs-node\]|\[swarm-node\]|\[carry\]/i

function said (output, profile) {
  const logFile = join(profile, 'diagnostics', 'logs', 'current.log')
  let log = output
  try { log += `\n${readFileSync(logFile, 'utf8')}` } catch {}
  return [...new Set(log.split('\n').filter((line) => SAID.test(line)).map((line) => line.replace(/^\S*\d{2}:\d{2}:\d{2}\S*\s*/, '').slice(0, 220)))].slice(0, 25)
}

/** Watches a started app until `site` shows, it exits, or `WATCH_MS` pass. */
async function watch (app, site) {
  const started = performance.now()
  let page
  while (performance.now() - started < WATCH_MS && app.child.exitCode === null) {
    const port = devToolsPort(app.output())
    if (port !== undefined) {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => [])
      page = siteTarget(targets, site.name) ?? page
      if (page !== undefined && site.title.test(page.title)) return { opened: true, ms: Math.round(performance.now() - started) }
    }
    await sleep(POLL_MS)
  }
  const words = page?.webSocketDebuggerUrl === undefined ? '' : await evaluate(page.webSocketDebuggerUrl, 'document.body?.innerText ?? ""').catch(() => '')
  const exit = app.child.exitCode === null ? '' : `the app exited (${String(app.child.exitCode)}); `
  return { opened: false, ms: Math.round(performance.now() - started), saw: `${exit}${page?.title ?? 'no page'}. ${String(words).replace(/\s+/g, ' ').slice(0, 300)}` }
}

const sourceApp = () => ({ executable: createRequire(import.meta.url)('electron'), before: [resolve('.')] })

const start = (app, profile, url) => launchPackaged(app.executable, { profile, env: PACKAGED_ENV, args: [...app.before, ...(url === undefined ? [] : [url])] })

/** Opens every site once in `profile` with `app`, so that it holds what a used profile holds. */
async function warm (app, profile, required = true) {
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ version: 2, values: { [MARKER]: true } }))
  for (const site of [...SITES, SWARM_SITE]) {
    const running = start(app, profile, `https://${site.name}/`)
    const result = await watch(running, site)
    console.log(`[eth-canary-profile] warming with ${site.name}: ${JSON.stringify(result)}`)
    await sleep(SETTLE_MS)
    await stop(running.child)
    // An older release that no longer opens the site has still written its profile, which is what those rows need.
    if (!result.opened && required && SITES.includes(site)) throw new Error(`${site.name} did not open in a fresh profile, so no row would mean anything`)
  }
}

/** A copy without the locks of the process that wrote it. */
function copyProfile (from, to) {
  cpSync(from, to, { recursive: true, filter: (path) => !/^(Singleton|lockfile$)/.test(basename(path)) })
}

function markerKept (profile) {
  try { return JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).values?.[MARKER] === true } catch { return false }
}

async function row (state, from, older) {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-state-'))
  let profile = join(folder, 'profile')
  copyProfile(from, profile)
  for (const name of state.beside ?? []) if (existsSync(join(older, name))) cpSync(join(older, name), join(profile, name), { recursive: true })
  const site = state.site ?? SITES[0]
  const app = sourceApp()
  let undo = () => {}
  let first
  try {
    const made = await state.prepare?.(profile)
    profile = made?.profile ?? profile
    undo = made?.undo ?? undo
    let running
    if (state.running === true) {
      first = start(app, profile)
      await sleep(15_000)
      running = first
      start(app, profile, `https://${site.name}/`)
    } else {
      if (state.killed === true) {
        const before = start(app, profile, `https://${site.name}/`)
        await sleep(6_000)
        before.child.kill('SIGKILL')
      }
      running = start(app, profile, `https://${site.name}/`)
    }
    const result = await watch(running, site)
    await stop(running.child)
    const logs = said(running.output(), profile)
    // A state nothing can be opened in is passed when the person is told what is wrong.
    const told = state.message !== undefined && running.output().includes(state.message)
    return { id: state.id, ...result, ...(told ? { opened: true, saw: 'no page: said that it cannot write to the profile folder' } : {}), ...(state.loses === MARKER || markerKept(profile) ? {} : { lost: 'the settings file' }), said: logs }
  } catch (error) {
    return { id: state.id, opened: false, ms: 0, saw: error.message, said: [] }
  } finally {
    if (first !== undefined) await stop(first.child)
    try { undo() } catch (error) { console.error(`[eth-canary-profile] ${state.id}: ${error.message}`) }
    try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) } catch {}
  }
}

const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\s+/g, ' ')

export function table (system, rows) {
  const lines = rows.map((r) => `| ${system} | ${r.id} | ${r.skipped !== undefined ? 'not run' : r.opened ? `${(r.ms / 1000).toFixed(1)} s` : 'FAILED'}${r.lost === undefined ? '' : `, lost ${r.lost}`} | ${cell(r.skipped ?? r.saw ?? '')} | ${cell((r.said ?? []).slice(0, 4).join(' / ')).slice(0, 500)} |`)
  return `| System | State | Opened | What the person saw | What the log said |\n|---|---|---|---|---|\n${lines.join('\n')}\n`
}

if (isInvokedDirectly(import.meta.url)) {
  const argv = process.argv.slice(2)
  const flag = (name) => { const at = argv.indexOf(name); return at === -1 ? undefined : argv[at + 1] || undefined }
  const out = resolve(flag('--out') ?? join('qa-artifacts', 'eth-profile'))
  mkdirSync(out, { recursive: true })
  const old = flag('--old')
  const system = { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[process.platform] ?? process.platform
  const root = mkdtempSync(join(tmpdir(), 'orivon-warm-'))
  const warmed = join(root, 'today')
  const older = join(root, 'old')
  const states = chosenStates(flag('--states'))
  await warm(sourceApp(), warmed)
  if (old !== undefined && states.some((state) => state.needsOld === true)) await warm({ executable: old, before: [] }, older, false)
  const rows = []
  for (const state of states) {
    const skipped = state.needsOld === true && old === undefined ? 'no older release was given' : state.when?.() === false ? 'not on this system' : undefined
    const result = skipped !== undefined ? { id: state.id, skipped, opened: true, ms: 0 } : await row(state, state.needsOld === true && state.beside === undefined ? older : warmed, older)
    console.log(`[eth-canary-profile] ${JSON.stringify(result)}`)
    rows.push(result)
    writeFileSync(join(out, 'rows.json'), JSON.stringify(rows, null, 1))
    writeFileSync(join(out, 'table.md'), table(system, rows))
  }
  const summary = table(system, rows)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  process.exit(rows.every((r) => r.opened && r.lost === undefined) ? 0 : 1)
}
