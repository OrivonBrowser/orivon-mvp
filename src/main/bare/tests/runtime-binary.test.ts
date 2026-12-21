import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import shipped from '../../../../resources/bare-runtime/bare-runtime.json'

const electron = vi.hoisted(() => ({ app: { isPackaged: false, getAppPath: (): string => '' } }))
vi.mock('electron', () => electron)

const { bareRuntimeStatus, bareRuntimeVersion, resolveBareRuntime } = await import('../runtime-binary.js')

const real = { platform: process.platform, arch: process.arch }
const pretend = (platform: string, arch: string): void => {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  Object.defineProperty(process, 'arch', { value: arch, configurable: true })
}

let empty: string
beforeEach(async () => {
  empty = await mkdtemp(join(tmpdir(), 'bare-runtime-binary-'))
  electron.app.getAppPath = () => empty
  pretend('linux', 'x64')
})
afterEach(async () => {
  pretend(real.platform, real.arch)
  await rm(empty, { recursive: true, force: true })
})

describe('the runtime of this system, from the pin the build compiles in', () => {
  it('reports the pinned version without touching the disk, and null where no runtime is pinned', () => {
    expect(bareRuntimeVersion()).toBe(shipped.version)
    pretend('linux', 'ia32')
    expect(bareRuntimeVersion()).toBeNull()
  })

  it('refuses a checkout whose runtime was never fetched, naming the step that fetches it', async () => {
    expect(await resolveBareRuntime()).toEqual({ ok: false, reason: 'missing', detail: expect.stringContaining(join(empty, 'resources', 'bare-runtime', 'linux-x64', 'bare')) as string })
    expect(await resolveBareRuntime()).toMatchObject({ detail: expect.stringContaining('node scripts/build/fetch-bare-runtime.mjs') as string })
  })

  it('shows the same state to the report', async () => {
    expect(await bareRuntimeStatus()).toEqual({ version: shipped.version, target: 'linux-x64', path: join(empty, 'resources', 'bare-runtime', 'linux-x64', 'bare'), state: 'missing', detail: expect.stringContaining('is missing') as string })
    pretend('freebsd', 'x64')
    expect(await bareRuntimeStatus()).toMatchObject({ version: null, state: 'unsupported-platform' })
  })
})
