// The program people get, with Orivon's real installer: SmartScreen on, the window as a person sees it, then a silent install that is started.
//   node real.mjs --setup <Orivon-Setup.exe> --out <folder> [--private-key <pem> --version <x.y.z> | --list <signed list>]
// With a key, for a program built to trust it, or a list already signed, the gateway's address is answered here with a list of that
// release and the package comes from GitHub. Without either everything is asked of the published addresses.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SETUP_LIST_NAME, setupListBody, signSetupList, windowsPackage } from '../../../scripts/release/setup-list.mjs'
import { LIMO, file, startServers } from './servers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const options = {}
for (let i = 2; i < process.argv.length; i += 2) options[process.argv[i].slice(2)] = process.argv[i + 1]
mkdirSync(options.out, { recursive: true })
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const powershell = (command) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], { encoding: 'utf8' }).trim()
const log = () => readFileSync(join(process.env.TEMP, 'Orivon-Setup.log'), 'utf8')
const leftovers = () => readdirSync(process.env.TEMP).filter((name) => /^Orivon-Setup-[0-9a-f]{16}$/.test(name))
const windows = () => powershell(`Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.Id)|$($_.ProcessName)|$($_.MainWindowTitle)|$($_.Path)" }`).split(/\r?\n/)

powershell(`New-Item -Force 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' | Out-Null
Set-ItemProperty 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' EnableSmartScreen 1 -Type DWord
Set-ItemProperty 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' ShellSmartScreenLevel 'Warn' -Type String
Set-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer' SmartScreenEnabled 'Warn' -Type String`)
console.log('defender realtime:', powershell('(Get-MpComputerStatus).RealTimeProtectionEnabled'))

async function signedList () {
  const repo = 'OrivonBrowser/orivon-mvp'
  const name = windowsPackage(options.version)
  const at = `https://github.com/${repo}/releases/download/v${options.version}`
  const { files } = await (await fetch(`${at}/ipfs.json`)).json()
  const size = Number((await fetch(`${at}/${name}`, { method: 'HEAD' })).headers.get('content-length'))
  const body = setupListBody(options.version, { name, size, sha256: files.find((entry) => entry.name === name).sha256 }, repo)
  return Buffer.from(signSetupList(body, readFileSync(options['private-key'], 'utf8')))
}
const list = options.list !== undefined ? readFileSync(options.list) : options['private-key'] === undefined ? null : await signedList()
const listed = list === null ? undefined : /^version (.+)$/m.exec(list.toString('utf8'))?.[1]
const servers = list === null ? null : await startServers(join(options.out, 'certificates'), [LIMO])
servers?.state.rules.set(`${LIMO}/${SETUP_LIST_NAME}`, file(list))
const problems = []
try {
  const began = Date.now()
  const shown = spawn(options.setup, [])
  let installer
  for (let i = 0; i < 300 && installer === undefined && shown.exitCode === null; i++) {
    await pause(1000)
    installer = windows().find((line) => /Orivon-Setup-[0-9.]+-x64/.test(line))
  }
  await pause(3000)
  powershell(`& '${join(here, 'window.ps1')}' -Id ${installer?.split('|')[0] ?? 0} -Do picture -What '${join(options.out, 'installer.png')}'`)
  const open = windows()
  console.log(`the installer's window after ${Math.round((Date.now() - began) / 1000)} s: ${installer ?? 'none'}\nwindows: ${open.join(' ; ')}`)
  if (installer === undefined) problems.push('the installer never showed its window')
  else {
    const path = installer.split('|')[3]
    const mark = powershell(`if (Get-Item -LiteralPath '${path}' -Stream Zone.Identifier -ErrorAction SilentlyContinue) { 'marked' } else { 'plain' }`)
    if (mark !== 'plain') problems.push('the package carries the Mark of the Web')
    execFileSync('taskkill', ['/F', '/PID', installer.split('|')[0]], { stdio: 'pipe' })
  }
  if (open.some((line) => /Security Warning|protected your PC/i.test(line))) problems.push('Windows warned about the package')
  for (let i = 0; i < 20 && shown.exitCode === null; i++) await pause(1000)
  if (shown.exitCode === null) problems.push('the setup program did not end after its installer')

  const code = await new Promise((resolve) => spawn(options.setup, ['/S']).on('exit', resolve))
  const orivon = join(process.env.LOCALAPPDATA, 'Programs', 'Orivon', 'Orivon.exe')
  const installed = existsSync(orivon) ? powershell(`(Get-Item '${orivon}').VersionInfo.ProductVersion`) : 'not there'
  console.log(`silent install: exit ${code}, Orivon ${installed}`)
  if (listed !== undefined && !`${installed}.`.startsWith(`${listed}.`)) problems.push(`the list names ${listed}, and Orivon is ${installed}`)
  if (code !== 0 || !existsSync(orivon)) problems.push('the silent install failed')
  else {
    const browser = spawn(orivon, [], { detached: true, stdio: 'ignore', env: { ...process.env, ORIVON_INTRO: 'off' } })
    await pause(25000)
    if (browser.exitCode !== null) problems.push(`Orivon ended by itself with ${browser.exitCode}`)
    try { execFileSync('taskkill', ['/F', '/T', '/IM', 'Orivon.exe'], { stdio: 'pipe' }) } catch {}
  }
  if (leftovers().length > 0) problems.push(`left behind: ${leftovers().join(', ')}`)
} finally {
  console.log(log())
  servers?.stop()
}
console.log(problems.length === 0 ? 'the real installer arrived and ran with no warning' : `PROBLEMS\n${problems.join('\n')}`)
process.exit(problems.length === 0 ? 0 : 1)
