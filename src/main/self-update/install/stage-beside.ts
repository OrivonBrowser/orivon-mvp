// The slow part of an install, done while the browser runs: the new copy made ready beside what it replaces, so that
// closing the browser only renames. An .exe and a .deb are used as they were downloaded.
import { chmodSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { InstallKind } from '../auto-update-types.js'
import type { Machine } from './machine.js'
import { beside } from './place.js'

export interface Staging {
  readonly kind: InstallKind
  readonly packagePath: string
  readonly target: string
  /** A folder of our own for a mount point. */
  readonly workDir: string
  readonly platform: NodeJS.Platform
  readonly machine: Machine
}

const BUNDLE = 'Orivon.app'

async function must (machine: Machine, command: string, args: readonly string[], what: string, cwd?: string): Promise<string> {
  const { code, stdout, stderr } = await machine.run(command, args, cwd)
  if (code !== 0) throw new Error(`${what} failed (exit code ${String(code)}): ${stderr.trim().split('\n').pop() ?? ''}`)
  return `${stdout}\n${stderr}`
}

async function unpack ({ packagePath, target, platform, machine }: Staging): Promise<void> {
  chmodSync(packagePath, 0o755)
  const work = beside(platform, target, 'extract')
  const staged = beside(platform, target, 'update')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { mode: 0o700 })
  try {
    await must(machine, packagePath, ['--appimage-extract'], 'unpacking the AppImage', work)
    const tree = join(work, 'squashfs-root')
    if (!machine.exists(join(tree, 'AppRun')) || !machine.exists(join(tree, 'orivon'))) throw new Error('the AppImage unpacked without an AppRun and an orivon program in it')
    rmSync(staged, { recursive: true, force: true })
    renameSync(tree, staged)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The Team ID of a signed bundle, or undefined for one signed ad hoc or not at all. */
async function teamOf (machine: Machine, bundle: string): Promise<string | undefined> {
  const { stdout, stderr } = await machine.run('/usr/bin/codesign', ['-dv', '--verbose=4', bundle])
  return /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(`${stdout}\n${stderr}`)?.[1]
}

async function copyFromDmg ({ packagePath, target, workDir, machine }: Staging): Promise<void> {
  const mount = join(workDir, 'mount')
  const staged = beside('darwin', target, 'update')
  try {
    // An earlier run cut short leaves the image mounted here, and a mounted folder cannot be removed.
    await machine.run('/usr/bin/hdiutil', ['detach', '-force', mount]).catch(() => undefined)
    rmSync(mount, { recursive: true, force: true })
    mkdirSync(mount, { recursive: true })
    await must(machine, '/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, packagePath], 'opening the disk image')
    try {
      rmSync(staged, { recursive: true, force: true })
      await must(machine, '/usr/bin/ditto', [posix.join(mount, BUNDLE), staged], 'copying Orivon out of the disk image')
    } finally {
      const detach = await machine.run('/usr/bin/hdiutil', ['detach', mount])
      if (detach.code !== 0) await machine.run('/usr/bin/hdiutil', ['detach', '-force', mount])
    }
    await must(machine, '/usr/bin/codesign', ['--verify', '--deep', '--strict', staged], 'checking the signature of the new Orivon')
    const team = await teamOf(machine, target)
    if (team !== undefined) {
      await must(machine, '/usr/bin/codesign', ['--verify', `-R=anchor apple generic and certificate leaf[subject.OU] = "${team}"`, staged], 'checking who signed the new Orivon')
    }
  } catch (error) {
    rmSync(staged, { recursive: true, force: true })
    throw error
  } finally {
    try { rmSync(mount, { recursive: true, force: true }) } catch { /* still mounted: the next run detaches it */ }
  }
}

/**
 * Puts the unpacked tree on the disk before it is marked ready: the install checks only that it is there, and a power cut
 * would leave a tree of empty files. An AppImage, an .exe and a .deb are hashed again at the install.
 */
async function flush (machine: Machine, platform: NodeJS.Platform, tree: string): Promise<void> {
  if (platform === 'linux') {
    // Only that tree's file system where `sync` can be told to.
    const only = await machine.run('sync', ['-f', tree]).catch(() => undefined)
    if (only?.code === 0) return
  }
  await must(machine, 'sync', [], 'writing the new Orivon to the disk')
}

async function makeTree (staging: Staging): Promise<void> {
  const { kind, machine, platform, target } = staging
  await (kind === 'unpacked' ? unpack(staging) : copyFromDmg(staging))
  const tree = beside(platform, target, 'update')
  try {
    await flush(machine, platform, tree)
  } catch (error) {
    rmSync(tree, { recursive: true, force: true })
    throw error
  }
}

export async function stageBeside (staging: Staging): Promise<void> {
  switch (staging.kind) {
    case 'appimage': {
      const staged = beside(staging.platform, staging.target, 'update')
      rmSync(staged, { force: true })
      await copyFile(staging.packagePath, staged)
      chmodSync(staged, 0o755)
      return
    }
    case 'unpacked':
    case 'mac': return await makeTree(staging)
    case 'deb':
    case 'nsis':
  }
}
