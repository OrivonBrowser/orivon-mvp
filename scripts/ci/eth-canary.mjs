/**
 * Runs the live `.eth` spec (src/packages/helios/e2e/e2e-eth-live.test.ts) once per setting a person's computer can have, one after
 * another, each on a fresh profile, and writes the table of what opened. .github/workflows/eth-canary.yml runs it
 * on Linux, Windows and macOS after the e2e build.
 *
 *   node scripts/ci/eth-canary.mjs [--settings default,clock-1h-behind,...] [--out <folder>] [--package <executable>]
 *   node scripts/ci/eth-canary.mjs --restore
 *
 * With `--package` each setting opens the sites in that installed package (eth-canary-packaged.mjs), not the source build.
 *
 * The clock, time zone and language settings change the computer itself and need administrator rights, so they run
 * only on a GitHub runner (GITHUB_ACTIONS=true) and are reported as not run anywhere else. `--restore` puts the
 * clock, the time zone and the language back to a runner's own (network time, UTC, en-US), for the workflow's
 * `always()` step: a runner left with a wrong clock loses its connection to GitHub.
 *
 * A clock that jumps hours or days forward makes Windows start every task that is now overdue (Defender's update among
 * them), which keeps a runner's processors and disk full for a while. A person whose clock has always been wrong has
 * none of that, so on Windows the row after such a jump starts only once the processors are calm, and says how long it
 * waited.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'
import { SITES } from './eth-canary-sites.mjs'
import { SIGN_IN } from './eth-canary-proxy-server.mjs'
import { readLocalProxyFault, startLocalProxy, systemProxyCommands, systemProxySet } from './eth-canary-system-proxy.mjs'

const SPEC = 'src/packages/helios/e2e/e2e-eth-live.test.ts'
const SPEC_TIMEOUT_MS = 20 * 60_000
/** How far the clock may be from what was set before the row is reported as not applied: half the smallest row, so a clock put right again never passes it. */
const CLOCK_TOLERANCE_MS = 15_000
const LONG_PATH_LENGTH = 120
/** A page whose last file came this long after its own title is told apart in the table. */
const LATE_MS = 5_000
/** Calm is the processors this idle in this many samples in a row, after at least this long for the work to begin. */
export const QUIET = { busy: 0.15, sampleMs: 5_000, samples: 2, leastMs: 20_000, mostMs: 8 * 60_000 }
/** A jump forward this long or longer wakes the work that is now overdue. */
const WAKING_JUMP_S = 3600

export const SETTINGS = [
  { id: 'default' },
  // The smallest errors the light client refuses a block for.
  { id: 'clock-30s-behind', clockSeconds: -30 },
  { id: 'clock-90s-ahead', clockSeconds: 90 },
  { id: 'clock-3m-behind', clockSeconds: -180 },
  { id: 'clock-5m-ahead', clockSeconds: 300 },
  { id: 'tz-kiritimati', zone: { iana: 'Pacific/Kiritimati', windows: 'Line Islands Standard Time' } },
  { id: 'tz-gmt-minus-12', zone: { iana: 'Etc/GMT+12', windows: 'Dateline Standard Time' } },
  { id: 'locale-th-TH', language: { tag: 'th-TH', calendar: 'buddhist' } },
  { id: 'locale-ar-SA', language: { tag: 'ar-SA', calendar: 'islamic-umalqura' } },
  { id: 'locale-tr-TR', language: { tag: 'tr-TR' } },
  { id: 'profile-non-ascii', profile: 'non-ascii' },
  { id: 'profile-long', profile: 'long' },
  // The policy "Prevent access to registry editing tools" of company and school computers, under which reg.exe refuses: 1 is its ordinary form, 2 its silent one.
  { id: 'registry-tools-off', registryToolsOff: 1 },
  { id: 'registry-tools-off-silent', registryToolsOff: 2 },
  // What a proxy or VPN program leaves when it stops badly: switched off and its server removed, the connection blob still saying a proxy.
  { id: 'proxy-leftover', proxyLeftover: true },
  // The system's own manual proxy, a program on this computer, on an open network.
  { id: 'system-proxy', proxy: true },
  // The same, asking for a username and password, which the spec gives where the person would be asked.
  { id: 'system-proxy-sign-in', proxy: true, signIn: true },
  // The rows that jump the clock by hours come last: what such a jump starts must not run into another row.
  { id: 'clock-1h-behind', clockSeconds: -3600 },
  { id: 'clock-2d-ahead', clockSeconds: 2 * 86_400 },
  { id: 'clock-2d-behind', clockSeconds: -2 * 86_400 }
]

export const UTC = { iana: 'Etc/UTC', windows: 'UTC' }

/** A folder for the profile to be made in: letters outside ASCII and spaces, or a path LONG_PATH_LENGTH long. */
export function profileParent (kind, base) {
  if (kind === 'non-ascii') return join(base, 'Użytkownik Ünï 用户')
  return join(base, 'a-very-long-profile-folder-name-'.repeat(8).slice(0, Math.max(1, LONG_PATH_LENGTH - base.length - 1)))
}

const powershell = (script) => ['powershell', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${script}`]]

const POLICY_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'

export const registryToolsOffCommands = (value) => [powershell(`New-Item -Path '${POLICY_KEY}' -Force | Out-Null; Set-ItemProperty -Path '${POLICY_KEY}' -Name DisableRegistryTools -Type DWord -Value ${String(value)}`)]
/** By PowerShell: the policy keeps reg.exe from taking itself away. */
export const registryToolsOnCommands = () => [powershell(`Remove-ItemProperty -Path '${POLICY_KEY}' -Name DisableRegistryTools -ErrorAction SilentlyContinue; exit 0`)]

const INTERNET_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const SAVED_SETTINGS = "(Join-Path $env:RUNNER_TEMP 'eth-canary-internet-settings.reg')"
/** A blob of the flags direct and proxy, with a server, as Internet Options writes it. */
export function leftoverBlob (server = '127.0.0.1:3128') {
  const word = (value) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes }
  const text = (value) => Buffer.concat([word(value.length), Buffer.from(value, 'latin1')])
  return Buffer.concat([word(0x46), word(2), word(3), text(server), text(''), text(''), Buffer.alloc(32)])
}
export const proxyLeftoverCommands = () => [powershell(`reg.exe export '${INTERNET_KEY.replace('HKCU:', 'HKCU')}' ${SAVED_SETTINGS} /y | Out-Null; Set-ItemProperty -Path '${INTERNET_KEY}' -Name ProxyEnable -Type DWord -Value 0; Remove-ItemProperty -Path '${INTERNET_KEY}' -Name ProxyServer -ErrorAction SilentlyContinue; Set-ItemProperty -Path '${INTERNET_KEY}' -Name AutoDetect -Type DWord -Value 0; Set-ItemProperty -Path '${INTERNET_KEY}\\Connections' -Name DefaultConnectionSettings -Type Binary -Value ([byte[]](${[...leftoverBlob()].join(',')}))`)]
export const proxyLeftoverRestoreCommands = () => [powershell(`$saved = ${SAVED_SETTINGS}; if (Test-Path $saved) { Remove-ItemProperty -Path '${INTERNET_KEY}' -Name AutoDetect -ErrorAction SilentlyContinue; cmd /c reg import $saved '2>&1' | Out-Null; Remove-Item $saved }; exit 0`)]

/** What `reg query` of a key every user has comes to now: the proof that the setting took. */
export function regQueryExit () {
  return spawnSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], { encoding: 'utf8', timeout: 30_000 }).status
}

/** The commands that set this computer's clock to `epochMs`, with whatever would set it right again stopped first; the last one sets it. */
export function clockCommands (platform, epochMs) {
  if (platform === 'linux') {
    return [
      ['sudo', ['timedatectl', 'set-ntp', 'false']],
      ['sudo', ['sh', '-c', 'systemctl stop chrony systemd-timesyncd 2>/dev/null || true']],
      ['sudo', ['date', '-u', '-s', `@${(epochMs / 1000).toFixed(3)}`]]
    ]
  }
  if (platform === 'darwin') {
    const at = new Date(epochMs).toISOString()
    // BSD date takes [[[mm]dd]HH]MM[[cc]yy][.ss].
    const stamp = `${at.slice(5, 7)}${at.slice(8, 10)}${at.slice(11, 13)}${at.slice(14, 16)}${at.slice(0, 4)}.${at.slice(17, 19)}`
    return [
      ['sudo', ['systemsetup', '-setusingnetworktime', 'off']],
      ['sudo', ['date', '-u', stamp]]
    ]
  }
  return [
    // vmictimesync is the virtual machine host's own time service, which moves a clock set behind forward again.
    powershell('Stop-Service w32time, vmictimesync -Force -ErrorAction SilentlyContinue'),
    powershell(`Set-Date -Date ([DateTimeOffset]::FromUnixTimeMilliseconds(${String(Math.round(epochMs))}).LocalDateTime) | Out-Null`)
  ]
}

/**
 * Moves a Windows clock by `ms` from where it is. PowerShell can take many seconds to start on a busy runner, and a
 * time worked out before it did is that much stale when set; a move from the clock's own reading is not.
 */
export const clockMoveCommands = (ms) => [powershell(`Set-Date -Adjust ([TimeSpan]::FromMilliseconds(${String(Math.round(ms))})) | Out-Null`)]

/** The commands that hand the clock back to network time. */
export function clockRestoreCommands (platform) {
  if (platform === 'linux') return [['sudo', ['sh', '-c', 'systemctl start chrony 2>/dev/null; timedatectl set-ntp true']]]
  if (platform === 'darwin') return [['sudo', ['systemsetup', '-setusingnetworktime', 'on']], ['sudo', ['sh', '-c', 'sntp -sS time.apple.com || true']]]
  return [powershell('Start-Service vmictimesync -ErrorAction SilentlyContinue; Start-Service w32time; w32tm /resync /force')]
}

export function zoneCommands (platform, zone) {
  if (platform === 'linux') return [['sudo', ['timedatectl', 'set-timezone', zone.iana]]]
  if (platform === 'darwin') return [['sudo', ['ln', '-sfn', `/var/db/timezone/zoneinfo/${zone.iana}`, '/etc/localtime']]]
  return [powershell(`Set-TimeZone -Id '${zone.windows}'`)]
}

/**
 * What sets the system's language and region: commands on macOS and Windows, a generated locale and variables on Linux.
 * @param {string} platform
 * @param {{ tag: string, calendar?: string }} language
 */
export function languageSetup (platform, { tag, calendar }) {
  const posix = `${tag.replace('-', '_')}.UTF-8`
  if (platform === 'linux') {
    return { commands: [['sudo', ['locale-gen', posix]]], env: { LANG: posix, LC_ALL: posix, LANGUAGE: tag.split('-')[0] } }
  }
  if (platform === 'darwin') {
    const region = `${tag.replace('-', '_')}${calendar === undefined ? '' : `@calendar=${calendar}`}`
    return { commands: [['defaults', ['write', '-g', 'AppleLanguages', '-array', tag]], ['defaults', ['write', '-g', 'AppleLocale', region]]], env: {} }
  }
  // A new interface language reaches a process only after signing in again, so the spec passes it to Orivon as well.
  return { commands: [powershell(`Set-Culture ${tag}; Set-WinUserLanguageList ${tag} -Force; Set-WinUILanguageOverride ${tag}`)], env: { ORIVON_ETH_LIVE_LANG: tag } }
}

export function languageRestoreCommands (platform) {
  // Linux sets variables for the spec's own process only.
  if (platform === 'linux') return []
  if (platform === 'darwin') return [['defaults', ['write', '-g', 'AppleLanguages', '-array', 'en-US']], ['defaults', ['write', '-g', 'AppleLocale', 'en_US']]]
  return [powershell('Set-Culture en-US; Set-WinUserLanguageList en-US -Force; Set-WinUILanguageOverride en-US')]
}

/** Whether what Orivon reports of its time zone and language is what the setting asked for, so a row never passes untested. */
export function settingSeen (setting, seen) {
  if (seen === undefined) return true
  if (setting.zone !== undefined) return seen.timeZone === setting.zone.iana
  if (setting.language !== undefined) {
    const { tag } = setting.language
    return String(seen.appLocale).split('-')[0] === tag.split('-')[0] || String(seen.systemLocale).startsWith(tag)
  }
  return true
}

/** Whether the setting changes the computer itself, which only a throwaway runner may. */
export const changesSystem = (setting) => setting.clockSeconds !== undefined || setting.zone !== undefined || setting.language !== undefined || setting.registryToolsOff !== undefined || setting.proxy === true || setting.proxyLeftover === true

/** The share of time the processors were busy between two readings of os.cpus(). */
export function busyShare (before, after) {
  const total = (list) => list.reduce((sum, { times }) => sum + times.user + times.nice + times.sys + times.idle + times.irq, 0)
  const idle = (list) => list.reduce((sum, { times }) => sum + times.idle, 0)
  const passed = total(after) - total(before)
  return passed <= 0 ? 0 : 1 - (idle(after) - idle(before)) / passed
}

/**
 * Waits until the machine is quiet, at most `QUIET.mostMs`.
 * @param {(ms: number) => number} sample the busy share over the next `ms`
 * @returns {{ waitedMs: number, quiet: boolean, busy: number[] }}
 */
export function waitForQuiet (sample, limits = QUIET) {
  const busy = []
  let waitedMs = 0
  let calm = 0
  while (waitedMs < limits.mostMs) {
    const share = sample(limits.sampleMs)
    waitedMs += limits.sampleMs
    busy.push(share)
    calm = share <= limits.busy ? calm + 1 : 0
    if (calm >= limits.samples && waitedMs >= limits.leastMs) return { waitedMs, quiet: true, busy }
  }
  return { waitedMs, quiet: false, busy }
}

function sampleProcessors (ms) {
  const before = cpus()
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  return busyShare(before, cpus())
}

/**
 * Whether setting the clock for this row jumps far enough forward to wake overdue work.
 * @param {{ clockSeconds?: number }} setting
 */
export const wakesOnSet = ({ clockSeconds }) => clockSeconds !== undefined && clockSeconds >= WAKING_JUMP_S
/**
 * The same for putting the clock right again after the row.
 * @param {{ clockSeconds?: number }} setting
 */
export const wakesOnRestore = ({ clockSeconds }) => clockSeconds !== undefined && clockSeconds <= -WAKING_JUMP_S

/** What a clock row's note says of the wait. */
export const quietNote = ({ waitedMs, quiet }) => `waited ${String(waitedMs / 1000)} s for a quiet machine${quiet ? '' : ', which was still busy'}`

function run (commands) {
  for (const [file, args] of commands) {
    const { status, error, stdout, stderr } = spawnSync(file, args, { encoding: 'utf8', timeout: 120_000 })
    if (status !== 0) throw new Error(`${file} ${args.join(' ')} failed (${error?.message ?? String(status)}): ${`${stdout ?? ''}${stderr ?? ''}`.trim()}`)
  }
}

/** Runs every command and only logs a failure: a restore goes on past a part that had nothing to undo. */
function restore (commands) {
  for (const command of commands) {
    try { run([command]) } catch (error) { console.error(`[eth-canary] restore: ${error.message}`) }
  }
}

/** What a row runs: the live spec on the source build, or the installed package at `executable`. */
export function rowArgs (executable) {
  const run = executable === undefined ? ['npx', 'vitest', 'run', '--config', 'test/vitest.e2e.config.ts', SPEC] : ['node', 'scripts/ci/eth-canary-packaged.mjs', executable]
  return ['scripts/run/run-headless.mjs', ...run]
}

function runSpec (env, executable) {
  const args = rowArgs(executable)
  return spawnSync(process.execPath, args, { stdio: 'inherit', env: { ...process.env, ...env }, timeout: SPEC_TIMEOUT_MS }).status
}

/** The right time as the monotonic clock carries it from the start of this process, whatever the system clock is set to meanwhile. */
function rightTime () {
  const startedAt = Date.now()
  const started = performance.now()
  return () => startedAt + (performance.now() - started)
}

/** The system clock as a new process reads it: on Windows a running one keeps its own copy for up to a minute after the clock is set. */
const systemNow = () => Number(spawnSync(process.execPath, ['-p', 'Date.now()'], { encoding: 'utf8' }).stdout)

/** Whether the clock was as far off as the row asked when the spec began and when it ended. */
export const clockHeld = (offByMs) => offByMs.every((ms) => Math.abs(ms) < CLOCK_TOLERANCE_MS)

/** @param {{ calm: boolean }} owed set when an earlier row's restore jumped the clock forward and nothing has waited since */
function runSetting (setting, out, platform, onRunner, trueNow, owed, executable) {
  const row = { id: setting.id, ...(setting.known === undefined ? {} : { known: setting.known }) }
  if (setting.proxyLeftover === true && platform !== 'win32') return { ...row, skipped: 'a Windows setting' }
  if (setting.proxy === true && platform === 'linux') return { ...row, skipped: 'the network rows have Linux\'s proxies' }
  if (setting.registryToolsOff !== undefined && platform !== 'win32') return { ...row, skipped: 'a Windows policy' }
  if (changesSystem(setting) && !onRunner) return { ...row, skipped: 'changes the computer, so it runs only on a GitHub runner' }
  const env = { ORIVON_ETH_LIVE: '1', ORIVON_ETH_LIVE_SETTING: setting.id, ORIVON_ETH_LIVE_OUT: join(out, setting.id) }
  if (setting.profile !== undefined) env.ORIVON_ETH_LIVE_PROFILE_PARENT = profileParent(setting.profile, tmpdir())
  /** How far the clock is from the one the row asks for. */
  const offBy = () => Math.round(systemNow() - trueNow() - setting.clockSeconds * 1000)
  const undo = []
  const proxyLog = join(out, `${setting.id}.proxy.jsonl`)
  let stopProxy = () => {}
  rmSync(join(out, setting.id), { recursive: true, force: true })
  rmSync(proxyLog, { force: true })
  try {
    if (setting.registryToolsOff !== undefined) {
      undo.push(...registryToolsOnCommands())
      run(registryToolsOffCommands(setting.registryToolsOff))
      row.regExit = regQueryExit()
      console.log(`[eth-canary] ${setting.id}: reg query of the Internet Settings key exits ${String(row.regExit)}`)
      if (row.regExit === 0) throw new Error('reg.exe still reads under the policy, so the row tests nothing')
    }
    if (setting.proxyLeftover === true) {
      undo.push(...proxyLeftoverRestoreCommands())
      run(proxyLeftoverCommands())
    }
    if (setting.proxy === true) {
      const { set, restore: unset } = systemProxyCommands(platform)
      stopProxy = startLocalProxy(proxyLog, setting.signIn === true)
      if (setting.signIn === true) env.ORIVON_ETH_LIVE_PROXY_SIGN_IN = SIGN_IN
      undo.push(...unset)
      run(set)
      if (!systemProxySet(platform)) throw new Error('the system does not read the proxy as set')
    }
    if (setting.zone !== undefined) {
      undo.push(...zoneCommands(platform, UTC))
      run(zoneCommands(platform, setting.zone))
    }
    if (setting.language !== undefined) {
      const { commands, env: extra } = languageSetup(platform, setting.language)
      undo.push(...languageRestoreCommands(platform))
      run(commands)
      Object.assign(env, extra)
    }
    if (setting.clockSeconds !== undefined) {
      undo.push(...clockRestoreCommands(platform))
      // Stopping a time service can take many seconds, so the time to set is read after it.
      run(clockCommands(platform, 0).slice(0, -1))
      run(clockCommands(platform, trueNow() + setting.clockSeconds * 1000).slice(-1))
      if (platform === 'win32' && !clockHeld([offBy()])) run(clockMoveCommands(-offBy()))
      row.clockOffByMs = [offBy()]
    }
    if (platform === 'win32' && (owed.calm || wakesOnSet(setting))) {
      owed.calm = false
      const waited = waitForQuiet(sampleProcessors)
      row.quiet = quietNote(waited)
      console.log(`[eth-canary] ${setting.id}: ${row.quiet}; processors busy ${waited.busy.map((share) => `${String(Math.round(share * 100))}%`).join(' ')}`)
    }
    row.status = runSpec(env, executable)
    if (setting.clockSeconds !== undefined) row.clockOffByMs.push(offBy())
  } catch (error) {
    row.error = error.message
  } finally {
    // The right time first, so it holds with no network; then network time takes over.
    if (setting.clockSeconds !== undefined) restore(clockCommands(platform, trueNow()).slice(-1))
    restore(undo)
    stopProxy()
    if (wakesOnRestore(setting)) owed.calm = true
  }
  try {
    row.result = JSON.parse(readFileSync(join(out, setting.id, 'result.json'), 'utf8'))
    if (!settingSeen(setting, row.result.seen)) row.error ??= 'Orivon did not see the setting'
  } catch {
    row.error ??= `the spec wrote no result (exit ${String(row.status)})`
  }
  if (setting.proxy === true) row.error ??= readLocalProxyFault(proxyLog)
  return row
}

const cell = (text) => String(text).replaceAll('|', '\\|').replace(/\s+/g, ' ')

/** One site's cell: the seconds it took to show, or what the person was left looking at. */
export function siteCell (attempts) {
  const last = attempts.at(-1)
  if (last === undefined) return 'not tried'
  const retried = attempts.length > 1 ? ` (try ${String(attempts.length)})` : ''
  if (last.ok) {
    // A page can be there to read long before the last of its files has come.
    const read = last.steps?.titleMs !== undefined && last.ms - last.steps.titleMs > LATE_MS ? ` (the page itself after ${(last.steps.titleMs / 1000).toFixed(1)} s)` : ''
    return `${(last.ms / 1000).toFixed(1)} s${read}${retried}`
  }
  return `${`FAILED after ${(last.ms / 1000).toFixed(0)} s: ${last.title || 'no page'}. ${last.words}`.slice(0, 300)}${retried}`
}

export function rowPassed (row) {
  if (row.skipped !== undefined) return true
  if (row.error !== undefined || (row.clockOffByMs !== undefined && !clockHeld(row.clockOffByMs))) return false
  // A row known to fail today turns no job red for the page; an error of its own still does.
  if (row.known !== undefined) return true
  return row.status === 0 && row.result?.sites.every((site) => site.attempts.at(-1)?.ok === true) === true
}

export function table (system, rows) {
  const head = `| System | Setting | ${SITES.map((site) => site.name).join(' | ')} | What Orivon saw |\n|---|---|${SITES.map(() => '---').join('|')}|---|`
  const lines = rows.map((row) => {
    if (row.skipped !== undefined) return `| ${system} | ${row.id} | ${SITES.map(() => 'not run').join(' | ')} | ${cell(row.skipped)} |`
    const sites = SITES.map(({ name }) => row.result === undefined ? 'FAILED' : cell(siteCell(row.result.sites.find((site) => site.name === name)?.attempts ?? [])))
    const seen = row.result?.seen
    const saw = seen === undefined ? '' : `${seen.timeZone}, language ${seen.appLocale}, region ${seen.systemLocale}, ${seen.calendar}`
    const clock = row.clockOffByMs === undefined || clockHeld(row.clockOffByMs) ? '' : `the clock was ${row.clockOffByMs.map((ms) => `${(ms / 1000).toFixed(0)} s`).join(', then ')} from what was asked; `
    const note = `${row.regExit === undefined ? '' : `reg query exits ${String(row.regExit)}; `}${clock}${row.quiet === undefined ? '' : `${row.quiet}; `}${row.error === undefined ? '' : `${row.error}; `}${row.known === undefined ? '' : `known: ${row.known}; `}`
    return `| ${system} | ${row.id} | ${sites.join(' | ')} | ${cell(`${note}${saw}`)} |`
  })
  return `${head}\n${lines.join('\n')}\n\n${firstTries(rows)}\n`
}

/** A site that opened on its second try passes its row, so the first tries that failed are counted beside the table. */
export function firstTries (rows) {
  const tried = rows.flatMap((row) => row.result?.sites ?? []).filter((site) => site.attempts.length > 0)
  const failed = tried.filter((site) => !site.attempts[0].ok).length
  return `First tries that did not open: ${String(failed)} of ${String(tried.length)}.`
}

/**
 * @param {string | undefined} list setting ids, comma separated; every setting without one
 * @returns {Array<{ id: string }>}
 */
export function chosenSettings (list) {
  if (list === undefined) return SETTINGS
  return list.split(',').map((id) => {
    const found = SETTINGS.find((setting) => setting.id === id.trim())
    if (found === undefined) throw new Error(`no setting ${id}: use ${SETTINGS.map((setting) => setting.id).join(', ')}`)
    return found
  })
}

if (isInvokedDirectly(import.meta.url)) {
  const argv = process.argv.slice(2)
  const flag = (name) => { const at = argv.indexOf(name); return at === -1 ? undefined : argv[at + 1] }
  const onRunner = process.env.GITHUB_ACTIONS === 'true'
  if (argv.includes('--restore')) {
    if (!onRunner) {
      console.error('[eth-canary] --restore changes the computer, so it runs only on a GitHub runner')
      process.exit(2)
    }
    restore([...(process.platform === 'win32' ? [...registryToolsOnCommands(), ...proxyLeftoverRestoreCommands()] : []), ...clockRestoreCommands(process.platform), ...zoneCommands(process.platform, UTC), ...languageRestoreCommands(process.platform), ...systemProxyCommands(process.platform).restore])
    process.exit(0)
  }
  // Not under qa-artifacts/latest/, which every vitest run empties: only the last setting's evidence would be left.
  const out = resolve(flag('--out') ?? join('qa-artifacts', 'eth-canary'))
  mkdirSync(out, { recursive: true })
  const system = { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[process.platform] ?? process.platform
  const rows = []
  const trueNow = rightTime()
  const owed = { calm: false }
  for (const setting of chosenSettings(flag('--settings'))) {
    console.log(`[eth-canary] ${system}: ${setting.id}`)
    rows.push(runSetting(setting, out, process.platform, onRunner, trueNow, owed, flag('--package')))
    writeFileSync(join(out, 'matrix.md'), table(system, rows))
  }
  const summary = table(system, rows)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  process.exit(rows.every(rowPassed) ? 0 : 1)
}
