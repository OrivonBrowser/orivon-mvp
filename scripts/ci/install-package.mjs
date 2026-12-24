/**
 * Installs a built or published Orivon package the way a person does and prints the path of the program it put in
 * place, for the eth canary (.github/workflows/eth-canary.yml). Windows: the NSIS installer, silent, into `<folder>`
 * when given. macOS: the app copied out of the dmg into `<folder>`, /Applications without one. Linux: the deb, by apt.
 * On Windows a second install over the first is an update, which keeps the person's profile.
 *
 *   node scripts/ci/install-package.mjs <package> [<folder>]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isInvokedDirectly } from '../lib/cli.mjs'

/** Where the installer of this package puts the program without a folder of the person's choosing. */
export const defaultWindowsFolder = (localAppData) => join(localAppData, 'Programs', 'Orivon')

/**
 * The command that runs the NSIS installer silently. `/D=` must come last and stay unquoted, so it needs
 * `windowsVerbatimArguments`.
 * @param {string} installer
 * @param {string | undefined} folder
 */
export function nsisArgs (installer, folder) {
  return { file: installer, args: folder === undefined ? ['/S'] : ['/S', `/D=${folder}`], options: { windowsVerbatimArguments: true } }
}

function run (file, args, options = {}) {
  const { status, error } = spawnSync(file, args, { stdio: ['ignore', 2, 2], timeout: 600_000, ...options })
  if (status !== 0) throw new Error(`${file} ${args.join(' ')} failed (${error?.message ?? String(status)})`)
}

function installWindows (installer, folder) {
  const { file, args, options } = nsisArgs(`"${installer}"`, folder)
  run(file, args, { ...options, shell: true })
  // The installer may start what it installed, which would hold the files and take the next launch.
  spawnSync('taskkill', ['/IM', 'Orivon.exe', '/T', '/F'], { stdio: 'ignore' })
  const exe = join(folder ?? defaultWindowsFolder(process.env.LOCALAPPDATA ?? ''), 'Orivon.exe')
  if (!existsSync(exe)) throw new Error(`the installer put no ${exe}`)
  return exe
}

function installMac (dmg, folder = '/Applications') {
  const mount = mkdtempSync(join(tmpdir(), 'orivon-dmg-'))
  const app = join(folder, 'Orivon.app')
  run('hdiutil', ['attach', dmg, '-nobrowse', '-mountpoint', mount])
  try {
    mkdirSync(folder, { recursive: true })
    rmSync(app, { recursive: true, force: true })
    run('cp', ['-R', join(mount, 'Orivon.app'), app])
  } finally {
    run('hdiutil', ['detach', mount])
  }
  return join(app, 'Contents', 'MacOS', 'Orivon')
}

function installLinux (deb) {
  run('sudo', ['apt-get', 'install', '-y', '--allow-downgrades', deb])
  return '/opt/Orivon/orivon'
}

/** The one package of `folder` this system installs, named as electron-builder names them. */
export function packageFor (names, platform, arch) {
  const wanted = { win32: /^Orivon-Setup-.*\.exe$/, darwin: new RegExp(`^Orivon-.*-${arch === 'x64' ? 'x64' : 'arm64'}\\.dmg$`), linux: /\.deb$/ }[platform]
  const found = names.filter((name) => wanted?.test(name) === true)
  if (found.length !== 1) throw new Error(`expected one package for ${platform} ${arch} among ${names.join(', ')}`)
  return found[0]
}

/** The command that prints the version the installed program says it is, so a log shows that an update replaced it. */
export function versionCommand (platform, exe) {
  if (platform === 'win32') return { file: 'powershell', args: ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe.replaceAll("'", "''")}').VersionInfo.ProductVersion`] }
  if (platform === 'darwin') return { file: 'defaults', args: ['read', join(exe, '..', '..', 'Info'), 'CFBundleShortVersionString'] }
  return { file: 'dpkg-query', args: ['-W', '-f=${Version}', 'orivon'] }
}

if (isInvokedDirectly(import.meta.url)) {
  const [given, folder] = process.argv.slice(2)
  if (given === undefined) {
    console.error('usage: node scripts/ci/install-package.mjs <package or folder of packages> [<install folder>]')
    process.exit(2)
  }
  let source = resolve(given)
  if (statSync(source).isDirectory()) source = join(source, packageFor(readdirSync(source), process.platform, process.arch))
  const install = { win32: installWindows, darwin: installMac, linux: installLinux }[process.platform]
  // The path alone on stdout: everything the installer prints goes to stderr.
  const exe = install(source, folder)
  const { file, args } = versionCommand(process.platform, exe)
  console.error(`[install-package] ${exe} is version ${String(spawnSync(file, args, { encoding: 'utf8' }).stdout).trim()}`)
  console.log(exe)
}
