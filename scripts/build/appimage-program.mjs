/**
 * Leaves the program file of a built AppImage uncompressed inside it: electron-builder calls this once for every
 * package it finishes (`artifactBuildCompleted` in electron-builder.yml), and it changes only an AppImage.
 *
 * An AppImage is read through a mount that unpacks each piece on one thread, at every start again, and the program is
 * most of what a start reads. electron-builder has no setting for one file, so the image is unpacked and packed again
 * with the same packer, the same runtime and the same options, plus that one exception.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, closeSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/** electron-builder's `Arch`, by its number. */
const ARCHES = ['ia32', 'x64', 'armv7l', 'arm64', 'universal']

function run (command, args, cwd) {
  const { status, error, stderr } = spawnSync(command, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' })
  if (status !== 0) throw new Error(`${command} ${args.slice(0, 2).join(' ')} failed: ${stderr ?? ''}`.trim(), { cause: error })
}

/** The packer and the runtime electron-builder itself packed the AppImage with. */
async function toolsOf (version, arch) {
  return await createRequire(import.meta.url)('app-builder-lib/out/toolsets/linux.js').getAppImageTools(version, arch)
}

/**
 * @param {{ file: string, program: string, tools: { mksquashfs: string, runtime: string }, exec?: (command: string, args: string[], cwd: string) => void }} options
 *   `program` is the name of the file to leave uncompressed.
 */
export function leaveUncompressed ({ file, program, tools, exec = run }) {
  const runtime = readFileSync(tools.runtime)
  // Beside the package and not in the system's temporary folder, which is often memory: the unpacked app is over 400 MB.
  const work = mkdtempSync(join(dirname(file), '.appimage-'))
  try {
    exec(file, ['--appimage-extract'], work)
    const packed = join(work, 'packed')
    exec(tools.mksquashfs, [
      join(work, 'squashfs-root'), packed, '-offset', String(runtime.length), '-all-root', '-noappend', '-no-progress', '-quiet',
      '-no-xattrs', '-no-fragments', '-comp', 'zstd', '-action', `uncompressed@name(${program})`
    ], work)
    const image = openSync(packed, 'r+')
    try { writeSync(image, runtime, 0, runtime.length, 0) } finally { closeSync(image) }
    chmodSync(packed, 0o755)
    renameSync(packed, file)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * electron-builder's hook. The second argument is for the tests: electron-builder passes the first alone.
 *
 * @param {{ file: string, arch: number, packager: { executableName: string, config: { toolsets?: { appimage?: string } } } }} built
 * @param {{ host?: { platform: string, arch: string }, tools?: (version: string | undefined, arch: number) => Promise<{ mksquashfs: string, runtime: string }>, leave?: (options: { file: string, program: string, tools: { mksquashfs: string, runtime: string } }) => void, log?: (line: string) => void }} [seams]
 */
export default async function artifactBuildCompleted ({ file, arch, packager }, { host = process, tools = toolsOf, leave = leaveUncompressed, log = console.log } = {}) {
  if (!file.endsWith('.AppImage')) return
  // The image unpacks itself, so only a machine that can run it can do this.
  if (host.platform !== 'linux' || host.arch !== ARCHES[arch]) {
    log(`[orivon] the AppImage keeps its program compressed and starts slower: it is for linux ${ARCHES[arch]}, and this machine is ${host.platform} ${host.arch}`)
    return
  }
  leave({ file, program: packager.executableName, tools: await tools(packager.config.toolsets?.appimage, arch) })
}
