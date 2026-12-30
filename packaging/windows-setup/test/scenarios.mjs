// Runs the setup program through everything that can go wrong on the way, on a throwaway Windows machine as administrator.
//   node scenarios.mjs --setup <built with the test keys> --package <package.exe> --private-key <pem> --out <folder> [--only <word>]
// The program under test is the shipped source with other keys in it (build.ps1 -TestKeys); nothing else differs.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SETUP_LIST_NAME, setupListBody, signSetupList, windowsPackage } from '../../../scripts/release/setup-list.mjs'
import { GITHUB, GITHUB_FILES, LIMO, SITE, file, page, redirect, startServers } from './servers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const options = {}
for (let i = 2; i < process.argv.length; i += 2) options[process.argv[i].slice(2)] = process.argv[i + 1]
const REPO = 'OrivonBrowser/orivon-mvp'
const VERSION = '9.9.9'
const NAME = windowsPackage(VERSION)
const MB = 1024 * 1024
const work = join(options.out, 'work')
mkdirSync(work, { recursive: true })

const key = readFileSync(options['private-key'], 'utf8')
const wrongKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const payload = Buffer.concat([readFileSync(options.package), randomBytes(24 * MB)])
const spoiled = Buffer.from(payload); spoiled[20 * MB] ^= 1
const describe = (bytes) => ({ name: NAME, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
const body = setupListBody(VERSION, describe(payload), REPO)
const list = Buffer.from(signSetupList(body, key))
const signed = (change) => file(Buffer.from(signSetupList(change(body), key)))

const LISTS = [`${LIMO}/${SETUP_LIST_NAME}`, `${GITHUB}/${REPO}/releases/latest/download/${SETUP_LIST_NAME}`, `${GITHUB}/${REPO}/releases/download/windows-setup/${SETUP_LIST_NAME}`, `${SITE}/${SETUP_LIST_NAME}`]
const AT_LIMO = `${LIMO}/${NAME}`
const AT_GITHUB = `${GITHUB}/${REPO}/releases/download/v${VERSION}/${NAME}`
const BEHIND_GITHUB = `${GITHUB_FILES}/package`

const servers = await startServers(join(work, 'certificates'))
const { state } = servers
function healthy () {
  state.rules = new Map([
    ...LISTS.map((at) => [at, file(list)]),
    [AT_LIMO, file(payload)], [AT_GITHUB, redirect(`https://${BEHIND_GITHUB}`)], [BEHIND_GITHUB, file(payload)]
  ])
  state.down = new Set()
  state.asked = []
}

const powershell = (...args) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Starts the program in a temporary folder of its own; `ended` resolves to everything a scenario judges. */
function start (name, { args = ['/S'], env = {}, temp = join(work, 'temp', name), setup = options.setup } = {}) {
  mkdirSync(temp, { recursive: true })
  const told = join(work, `${name}.txt`)
  rmSync(told, { force: true })
  const began = Date.now()
  const child = spawn(setup, args, { env: { ...process.env, TMP: temp, TEMP: temp, SETUP_TEST_OUT: told, ...env }, windowsVerbatimArguments: true })
  const ended = new Promise((resolve) => child.on('exit', (code) => {
    const log = existsSync(join(temp, 'Orivon-Setup.log')) ? readFileSync(join(temp, 'Orivon-Setup.log'), 'utf8') : ''
    const ran = existsSync(told) ? Object.fromEntries(readFileSync(told, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])) : null
    resolve({ code, log, ran, left: readdirSync(temp).filter((entry) => entry !== 'Orivon-Setup.log'), seconds: (Date.now() - began) / 1000, asked: [...state.asked] })
  }))
  return { child, ended }
}
const run = async (name, how) => await start(name, how).ended

const scenarios = []
const scenario = (name, body) => scenarios.push({ name, body })
function expect (what, found, wanted) {
  if (JSON.stringify(found) !== JSON.stringify(wanted)) throw new Error(`${what}: found ${JSON.stringify(found)}, wanted ${JSON.stringify(wanted)}`)
}
function installed (result) {
  expect('exit code, the installer\'s own', result.code, 7)
  expect('files left behind', result.left, [])
  expect('the installer carries the Mark of the Web', result.ran?.marked, '0')
  expect('the checked file could be renamed', result.ran.movable, '0')
  expect('the checked file could be changed', result.ran.writable, '0')
}
function refused (result) {
  expect('exit code', result.code, 2)
  expect('an installer ran', result.ran, null)
  expect('files left behind', result.left, [])
}

scenario('all is well: everything comes from the gateway', async (name) => {
  const result = await run(name, { args: ['/S', '/D=C:\\Some Folder\\Orivon'] })
  installed(result)
  expect('asked', result.asked, [LISTS[0], AT_LIMO])
  expect('current folder', result.ran.folder.toLowerCase(), homedir().toLowerCase())
  if (!result.ran.command.endsWith(`${NAME}" /S /D=C:\\Some Folder\\Orivon`)) throw new Error(`arguments: ${result.ran.command}`)
})
scenario('the gateway is down: everything comes from GitHub', async (name) => {
  state.down.add(LIMO)
  const result = await run(name)
  installed(result)
  expect('the last address', result.asked.at(-1), BEHIND_GITHUB)
})
scenario('a login page answers in place of the gateway', async (name) => {
  state.rules.set(LISTS[0], page('<html>Sign in to this network</html>'))
  installed(await run(name))
})
scenario('a list signed by a stranger is passed over', async (name) => {
  state.rules.set(LISTS[0], file(Buffer.from(signSetupList(body.replaceAll(describe(payload).sha256, '0'.repeat(64)), wrongKey))))
  const result = await run(name)
  installed(result)
  if (!result.log.includes('not a list Orivon signed')) throw new Error(result.log)
})
scenario('only strangers answer: nothing runs', async (name) => {
  for (const at of LISTS) state.rules.set(at, file(Buffer.from(signSetupList(body, wrongKey))))
  refused(await run(name))
})
scenario('a list changed after signing is passed over', async (name) => {
  for (const at of LISTS) state.rules.set(at, file(Buffer.from(list.toString().replace('9.9.9', '9.9.8'))))
  refused(await run(name))
})
scenario('a list far too long is not read', async (name) => {
  state.rules.set(LISTS[0], file(randomBytes(5 * MB)))
  installed(await run(name))
})
scenario('the newest release has no list yet: the standing copy serves', async (name) => {
  state.down.add(LIMO)
  state.rules.delete(LISTS[1])
  installed(await run(name))
})
scenario('GitHub and the gateway are gone: the site names another place', async (name) => {
  state.down.add(LIMO).add(GITHUB)
  state.rules.set(LISTS[3], signed((text) => text.replace(/from https:\/\/github.*/, `from https://${SITE}/${NAME}`)))
  state.rules.set(`${SITE}/${NAME}`, file(payload))
  installed(await run(name))
})
scenario('the gateway breaks off: GitHub goes on from there', async (name) => {
  state.rules.set(AT_LIMO, file(payload, { breakAt: 10 * MB }))
  const result = await run(name)
  installed(result)
  const last = /bytes=(\d+)-$/.exec(result.asked.at(-1))
  if (last === null || Number(last[1]) < 5 * MB) throw new Error(`not resumed: ${result.asked.at(-1)}`)
})
scenario('a source that cannot give a part sends the whole', async (name) => {
  state.rules.set(AT_LIMO, file(payload, { breakAt: 10 * MB }))
  state.rules.set(BEHIND_GITHUB, file(payload, { ranges: false }))
  installed(await run(name))
})
scenario('a spoiled package is thrown away and fetched elsewhere', async (name) => {
  state.rules.set(AT_LIMO, file(spoiled))
  const result = await run(name)
  installed(result)
  expect('the last address', result.asked.at(-1), BEHIND_GITHUB)
})
scenario('a spoiled beginning and a good end: fetched again whole', async (name) => {
  const start = Buffer.from(payload); start[5 * MB] ^= 1
  state.rules.set(AT_LIMO, file(start, { breakAt: 10 * MB }))
  installed(await run(name))
})
scenario('every package is spoiled: nothing runs', async (name) => {
  state.rules.set(AT_LIMO, file(spoiled))
  state.rules.set(BEHIND_GITHUB, file(spoiled))
  refused(await run(name))
})
scenario('more bytes than the list says: nothing runs from there', async (name) => {
  state.rules.set(AT_LIMO, file(Buffer.concat([payload, payload])))
  installed(await run(name))
})
scenario('the gateway never answers the download', async (name) => {
  state.rules.set(AT_LIMO, file(payload, { silent: true }))
  const result = await run(name)
  installed(result)
  if (result.seconds > 90) throw new Error(`took ${result.seconds} s`)
})
scenario('the gateway crawls: GitHub takes over', async (name) => {
  state.rules.set(AT_LIMO, file(payload, { perSecond: 20 * 1024 }))
  const result = await run(name)
  installed(result)
  if (!result.log.includes('trying the next source')) throw new Error(result.log)
})
scenario('no internet at all', async (name) => {
  for (const host of [LIMO, GITHUB, SITE]) state.down.add(host)
  refused(await run(name))
})
scenario('no package for this Windows', async (name) => {
  for (const at of LISTS) state.rules.set(at, signed((text) => text.replaceAll(/^for (\S+) \d+$/gm, 'for $1 99999')))
  refused(await run(name))
})
scenario('words a later list may add are skipped', async (name) => {
  state.rules.set(LISTS[0], signed((text) => `colour blue\n${text.replace('from ', 'mood calm\nfrom ')}package Other.exe 1 ${'0'.repeat(64)}\nfor x64 1\nfor arm64 1\n`))
  const result = await run(name)
  installed(result)
  expect('asked', result.asked, [LISTS[0], AT_LIMO])
})
scenario('arguments the list gives come before the person\'s', async (name) => {
  state.rules.set(LISTS[0], signed((text) => text.replace('from ', 'arguments --from-setup\nfrom ')))
  const result = await run(name)
  installed(result)
  if (!result.ran.command.endsWith('" --from-setup /S')) throw new Error(result.ran.command)
})
scenario('a file that is no program is not started', async (name) => {
  const text = Buffer.from('not a program at all\n'.repeat(1000))
  state.rules.set(LISTS[0], file(Buffer.from(signSetupList(setupListBody(VERSION, describe(text), REPO), key))))
  state.rules.set(AT_LIMO, file(text))
  refused(await run(name))
})
scenario('a folder name with spaces and other alphabets', async (name) => {
  installed(await run(name, { temp: join(work, 'temp', 'J\u00fcrgen \u6f22\u5b57 \u0416 & co') }))
})
scenario('the drive is full', async (name) => {
  const disk = join(work, 'small.vhd')
  writeFileSync(join(work, 'make.txt'), `create vdisk file="${disk}" maximum=40 type=fixed\nselect vdisk file="${disk}"\nattach vdisk\ncreate partition primary\nformat fs=ntfs quick\nassign letter=T\n`)
  writeFileSync(join(work, 'drop.txt'), `select vdisk file="${disk}"\ndetach vdisk\n`)
  execFileSync('diskpart', ['/s', join(work, 'make.txt')], { stdio: 'pipe' })
  try {
    const result = await run(name, { temp: 'T:\\temp' })
    refused(result)
    if (!/are needed|error 112/.test(result.log)) throw new Error(result.log)
  } finally { execFileSync('diskpart', ['/s', join(work, 'drop.txt')], { stdio: 'pipe' }) }
})
scenario('DLLs planted beside the program are never loaded', async (name) => {
  const folder = join(work, 'downloads')
  mkdirSync(folder, { recursive: true })
  const setup = join(folder, 'Orivon-Setup (3).exe')
  copyFileSync(options.setup, setup)
  for (const dll of ['winhttp', 'bcrypt', 'comctl32', 'version', 'uxtheme', 'dwmapi', 'cryptbase', 'cryptsp', 'profapi', 'propsys', 'webio', 'iphlpapi', 'dnsapi', 'mswsock', 'schannel', 'ncrypt', 'ntmarta', 'textshaping', 'wintypes', 'windows.storage', 'edputil', 'urlmon', 'sspicli', 'userenv']) {
    writeFileSync(join(folder, `${dll}.dll`), 'not a library')
  }
  installed(await run(name, { setup }))
  const shown = start(name, { setup, args: [], env: { SETUP_TEST_WAIT: '2000' } })
  installed(await shown.ended)
})
scenario('a tag in the program\'s own name reaches the installer\'s', async (name) => {
  const folder = join(work, 'tagged')
  mkdirSync(folder, { recursive: true })
  for (const [own, wanted] of [['Orivon-Setup.freetube.exe', '.freetube.exe'], ['Orivon-Setup.freetube (2).exe', '.freetube.exe'], ['Orivon-Setup (2).exe', '-x64.exe'], ['Orivon.Setup.exe', '-x64.exe'], ['a.b.exe', '-x64.exe']]) {
    healthy()
    copyFileSync(options.setup, join(folder, own))
    const result = await run(name, { setup: join(folder, own) })
    installed(result)
    if (!result.ran.command.includes(`${wanted}"`)) throw new Error(`${own}: ${result.ran.command}`)
  }
})
scenario('a person with no administrator rights', async (name) => {
  const folder = 'C:\\setup-person'
  mkdirSync(folder, { recursive: true })
  copyFileSync(options.setup, join(folder, 'Orivon-Setup.exe'))
  execFileSync('icacls', [folder, '/grant', '*S-1-5-32-545:(OI)(CI)F'], { stdio: 'pipe' })
  writeFileSync(join(folder, 'go.cmd'), `@set SETUP_TEST_OUT=${folder}\\told.txt\r\n@"${folder}\\Orivon-Setup.exe" /S\r\n@echo %ERRORLEVEL% > ${folder}\\code.txt\r\n@copy "%TEMP%\\Orivon-Setup.log" ${folder}\\log.txt >nul\r\n@dir /b "%TEMP%" > ${folder}\\left.txt\r\n`)
  const word = `Aa1!${randomBytes(12).toString('hex')}`
  powershell('-Command', `$p = ConvertTo-SecureString '${word}' -AsPlainText -Force; New-LocalUser setupperson -Password $p | Out-Null; Add-LocalGroupMember -SID S-1-5-32-545 -Member setupperson -ErrorAction SilentlyContinue; $c = New-Object Management.Automation.PSCredential('setupperson', $p); $r = Start-Process cmd.exe -ArgumentList '/c ${folder}\\go.cmd' -Credential $c -LoadUserProfile -WorkingDirectory C:\\ -PassThru; $r.WaitForExit(120000) | Out-Null`)
  const log = existsSync(join(folder, 'log.txt')) ? readFileSync(join(folder, 'log.txt'), 'utf8') : 'no log'
  if (!existsSync(join(folder, 'code.txt')) || readFileSync(join(folder, 'code.txt'), 'utf8').trim() !== '7') throw new Error(`not installed: ${log}`)
  if (/Orivon-Setup-/.test(readFileSync(join(folder, 'left.txt'), 'utf8'))) throw new Error('files left behind')
  if (!/folder=C:\\Users\\setupperson/i.test(readFileSync(join(folder, 'told.txt'), 'utf8'))) throw new Error('started in another folder')
})

const window = (id, action, what = '') => {
  try { return powershell('-File', join(here, 'window.ps1'), String(id), action, what) } catch (error) { return `${error.stdout ?? ''}${error.stderr ?? ''}` }
}
const picture = (name) => join(options.out, `${basename(options.setup, '.exe')}-${name}.png`)
scenario('window: progress is shown, then the installer takes over', async (name) => {
  state.rules.set(AT_LIMO, file(payload, { perSecond: 4 * MB }))
  const shown = start(name, { args: [] })
  await pause(4000)
  const text = window(shown.child.pid, 'read')
  window(shown.child.pid, 'picture', picture('progress'))
  installed(await shown.ended)
  if (!/Downloading Orivon 9\.9\.9: \d+ of 26 MB/.test(text) || !text.includes('Installing Orivon')) throw new Error(text)
})
scenario('window: Cancel stops at once and leaves nothing', async (name) => {
  state.rules.set(AT_LIMO, file(payload, { silent: true }))
  const shown = start(name, { args: [] })
  await pause(4000)
  const pressed = window(shown.child.pid, 'press', 'Cancel')
  const at = Date.now()
  const result = await shown.ended
  expect('pressed', pressed.trim(), 'pressed')
  expect('exit code', result.code, 1)
  expect('files left behind', result.left, [])
  if (Date.now() - at > 5000) throw new Error('slow to stop')
})
scenario('window: with no internet it says so, and Try again works', async (name) => {
  for (const host of [LIMO, GITHUB, SITE]) state.down.add(host)
  const shown = start(name, { args: [] })
  let text = ''
  for (let i = 0; i < 40 && !text.includes('Orivon could not be found'); i++) { await pause(1000); text = window(shown.child.pid, 'read') }
  window(shown.child.pid, 'picture', picture('no-internet'))
  healthy()
  const pressed = window(shown.child.pid, 'press', 'Try again')
  installed(await shown.ended)
  if (!text.includes('Orivon could not be found')) throw new Error(text)
  expect('pressed', pressed.trim(), 'pressed')
})
scenario('window: Smart App Control on, the Store is offered', async (name) => {
  const policy = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy'
  let before = null
  try { before = /0x(\d+)/.exec(execFileSync('reg', ['query', policy, '/v', 'VerifiedAndReputablePolicyState'], { encoding: 'utf8', stdio: 'pipe' }))?.[1] ?? null } catch {}
  execFileSync('reg', ['add', policy, '/v', 'VerifiedAndReputablePolicyState', '/t', 'REG_DWORD', '/d', '1', '/f'], { stdio: 'pipe' })
  try {
    const shown = start(name, { args: [] })
    let text = ''
    for (let i = 0; i < 20 && !text.includes('Microsoft Store on this computer'); i++) { await pause(1000); text = window(shown.child.pid, 'read') }
    window(shown.child.pid, 'picture', picture('smart-app-control'))
    window(shown.child.pid, 'press', 'Close')
    const result = await shown.ended
    refused(result)
    if (!text.includes('Open the Microsoft Store')) throw new Error(text)
  } finally {
    if (before === null) execFileSync('reg', ['delete', policy, '/v', 'VerifiedAndReputablePolicyState', '/f'], { stdio: 'pipe' })
    else execFileSync('reg', ['add', policy, '/v', 'VerifiedAndReputablePolicyState', '/t', 'REG_DWORD', '/d', before, '/f'], { stdio: 'pipe' })
  }
})
scenario('window: a second start shows the first', async (name) => {
  state.rules.set(AT_LIMO, file(payload, { perSecond: 3 * MB }))
  const first = start(name, { args: [] })
  await pause(3000)
  const second = await run(`${name} 2`, { args: [] })
  installed(await first.ended)
  expect('the second one\'s exit code', second.code, 1)
  expect('the second one ran an installer', second.ran, null)
})

const failed = []
for (const { name, body: act } of scenarios) {
  if (options.only !== undefined && !name.includes(options.only)) continue
  healthy()
  const began = Date.now()
  try {
    await act(name.replaceAll(/[^a-z0-9 ]/gi, ''))
    console.log(`ok    ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`)
  } catch (error) {
    failed.push(name)
    console.log(`FAIL  ${name}\n      ${String(error.message).replaceAll('\n', '\n      ')}\n      asked: ${state.asked.join(', ')}`)
  }
}
servers.stop()
console.log(failed.length === 0 ? `all ${scenarios.length} scenarios passed` : `${failed.length} of ${scenarios.length} failed`)
process.exit(failed.length === 0 ? 0 : 1)
