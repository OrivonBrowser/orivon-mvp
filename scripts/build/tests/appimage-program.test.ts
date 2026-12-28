import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import artifactBuildCompleted, { leaveUncompressed } from '../appimage-program.mjs'

const HOST = { platform: 'linux', arch: 'x64' }
const X64 = 1
let root = ''
let file = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-appimage-'))
  file = join(root, 'Orivon.AppImage')
  writeFileSync(file, 'as built')
  writeFileSync(join(root, 'runtime'), 'RUNTIME')
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const tools = (): { mksquashfs: string, runtime: string } => ({ mksquashfs: '/tools/mksquashfs', runtime: join(root, 'runtime') })

/** Stands in for the image unpacking itself and for the packer, which leaves room for the runtime at the front. */
const exec = (command: string, args: string[], cwd: string): void => {
  if (command === file) mkdirSync(join(cwd, 'squashfs-root'))
  else writeFileSync(args[1] as string, `${'\0'.repeat(Number(args[3]))}packed`)
}

describe('leaveUncompressed', () => {
  it('packs the unpacked image again with the program uncompressed and the runtime in front, and leaves nothing else', () => {
    const calls = vi.fn(exec)
    leaveUncompressed({ file, program: 'orivon', tools: tools(), exec: calls })
    expect(calls.mock.calls[0]?.slice(0, 2)).toEqual([file, ['--appimage-extract']])
    const [packer, args] = calls.mock.calls[1] as [string, string[], string]
    expect(packer).toBe('/tools/mksquashfs')
    expect(args[0]).toMatch(/squashfs-root$/)
    expect(args.slice(2)).toEqual(['-offset', '7', '-all-root', '-noappend', '-no-progress', '-quiet', '-no-xattrs', '-no-fragments', '-comp', 'zstd', '-action', 'uncompressed@name(orivon)'])
    expect(readFileSync(file, 'utf8')).toBe('RUNTIMEpacked')
    expect(statSync(file).mode & 0o777).toBe(0o755)
    expect(readdirSync(root).sort()).toEqual(['Orivon.AppImage', 'runtime'])
  })

  it('keeps the image as built, and says so, when it cannot be packed again', () => {
    const failing = (command: string, args: string[], cwd: string): void => {
      if (command !== file) throw new Error('the packer failed')
      exec(command, args, cwd)
    }
    expect(() => { leaveUncompressed({ file, program: 'orivon', tools: tools(), exec: failing }) }).toThrow('the packer failed')
    expect(readFileSync(file, 'utf8')).toBe('as built')
    expect(readdirSync(root).sort()).toEqual(['Orivon.AppImage', 'runtime'])
  })
})

describe('the hook electron-builder calls', () => {
  const packager = { executableName: 'orivon', config: { toolsets: { appimage: '1.0.3' } } }

  it('changes an AppImage, with the tools it was packed with', async () => {
    const leave = vi.fn()
    const asked = vi.fn(async () => tools())
    await artifactBuildCompleted({ file, arch: X64, packager }, { host: HOST, tools: asked, leave })
    expect(asked).toHaveBeenCalledWith('1.0.3', X64)
    expect(leave).toHaveBeenCalledWith({ file, program: 'orivon', tools: tools() })
  })

  it('leaves every other package alone', async () => {
    const leave = vi.fn()
    await artifactBuildCompleted({ file: join(root, 'orivon_1_amd64.deb'), arch: X64, packager }, { host: HOST, leave })
    expect(leave).not.toHaveBeenCalled()
  })

  it.each([
    ['another system', { platform: 'darwin', arch: 'x64' }],
    ['another processor', { platform: 'linux', arch: 'arm64' }]
  ])('leaves the image as built on %s, which cannot run it, and says so in one line', async (_what, host) => {
    const leave = vi.fn()
    const log = vi.fn()
    await artifactBuildCompleted({ file, arch: X64, packager }, { host, leave, log })
    expect(leave).not.toHaveBeenCalled()
    expect(log.mock.calls).toEqual([[`[orivon] the AppImage keeps its program compressed and starts slower: it is for linux x64, and this machine is ${host.platform} ${host.arch}`]])
  })

  it('is named in the configuration, beside the runtime this packs with and the only compression it reads', () => {
    const config = readFileSync(new URL('../../../electron-builder.yml', import.meta.url), 'utf8')
    expect(config).toContain('\nartifactBuildCompleted: ./scripts/build/appimage-program.mjs\n')
    expect(config).toMatch(/\ntoolsets:\n {2}appimage: "1\./)
    expect(existsSync(new URL('../../../node_modules/app-builder-lib/out/toolsets/linux.js', import.meta.url))).toBe(true)
  })
})
