import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => {
  const switches = new Map<string, string>()
  const once = new Map<string, () => void>()
  const on = new Map<string, (event: unknown, details: unknown) => void>()
  const shell = { name: 'shell' }
  const own = { session: shell, isDestroyed: () => false, isLoading: () => false, executeJavaScript: async (): Promise<string> => 'ANGLE (NVIDIA Corporation, NVIDIA GeForce)' }
  return {
    switches,
    once,
    on,
    shell,
    webContents: { getAllWebContents: () => [{ ...own, session: {}, executeJavaScript: async (): Promise<string> => 'ANGLE (Intel)' }, own] },
    app: {
      commandLine: {
        hasSwitch: (name: string) => switches.has(name),
        getSwitchValue: (name: string) => switches.get(name) ?? '',
        appendSwitch: (name: string, value = '') => { switches.set(name, value) },
        removeSwitch: (name: string) => { switches.delete(name) }
      },
      once: (name: string, run: () => void) => { once.set(name, run) },
      on: (name: string, run: (event: unknown, details: unknown) => void) => { on.set(name, run) },
      off: () => {},
      getGPUFeatureStatus: () => ({ gpu_compositing: 'enabled' })
    }
  }
})

vi.mock('electron', () => ({ app: electron.app, webContents: electron.webContents }))

// What `/sys`, the driver folders and `/proc` hold on the computer under test.
const system = vi.hoisted(() => ({ files: new Map<string, string>(), folders: new Map<string, string[]>() }))
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>()
  const outside = (path: unknown): path is string => typeof path === 'string' && /^\/(sys|proc|etc\/vulkan|usr)\b/.test(path)
  return {
    ...real,
    readFileSync: ((path: string, encoding: never) => outside(path) ? (system.files.get(path) ?? (() => { throw new Error('ENOENT') })()) : real.readFileSync(path, encoding)) as typeof real.readFileSync,
    readdirSync: ((path: string) => outside(path) ? (system.folders.get(path) ?? []) : real.readdirSync(path)) as typeof real.readdirSync
  }
})

const VARIABLES = ['VK_DRIVER_FILES', 'VK_ICD_FILENAMES']
let dir: string
const platform = process.platform
const env = { ...process.env }

function twoCards (): void {
  system.folders.set('/sys/class/drm', ['card1', 'card1-eDP-1', 'card2', 'renderD128'])
  system.files.set('/sys/class/drm/card1/device/vendor', '0x8086\n')
  system.files.set('/sys/class/drm/card1/device/boot_vga', '1\n')
  system.files.set('/sys/class/drm/card2/device/vendor', '0x10de\n')
  system.folders.set('/usr/share/vulkan/icd.d', ['intel_icd.json', 'nvidia_icd.json'])
}

beforeEach(() => {
  vi.resetModules()
  dir = mkdtempSync(join(tmpdir(), 'orivon-hybrid-'))
  electron.switches.clear()
  electron.once.clear()
  electron.on.clear()
  system.files.clear()
  system.folders.clear()
  for (const name of Object.keys(process.env)) if (/^(VK_|__NV|__VK|__EGL|DRI_PRIME)/.test(name)) delete process.env[name]
  process.env['XDG_SESSION_TYPE'] = 'wayland'
  Object.defineProperty(process, 'platform', { value: 'linux' })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  process.env = { ...env }
  rmSync(dir, { recursive: true, force: true })
})

const runner = async (): Promise<typeof import('../wayland-hybrid-runner.js')> => await import('../wayland-hybrid-runner.js')
const record = (): Record<string, unknown> => JSON.parse(readFileSync(join(dir, 'wayland-two-cards.json'), 'utf8')) as Record<string, unknown>

describe('a run on a computer with the two cards', () => {
  it('gives the drivers to the graphics process for the time it starts, and takes everything back at ready', async () => {
    twoCards()
    const { startWaylandHybrid, waylandHybridReading } = await runner()
    startWaylandHybrid(dir)
    expect(electron.switches.has('no-zygote')).toBe(true)
    expect(electron.switches.get('enable-features')).toBe('ForceEnableWebGpuInterop')
    for (const name of VARIABLES) expect(process.env[name]).toBe('/usr/share/vulkan/icd.d/intel_icd.json')

    system.folders.set('/proc/self/task', ['1'])
    system.files.set('/proc/self/task/1/children', '42 ')
    system.files.set('/proc/42/cmdline', 'electron\0--type=gpu-process\0')
    electron.once.get('ready')?.()
    expect(electron.switches.has('no-zygote')).toBe(false)
    for (const name of VARIABLES) expect(process.env[name]).toBeUndefined()
    expect(waylandHybridReading()).toMatchObject({ applied: true, card: 'intel', why: 'boot-display', inPlace: true, revert: null })
  })

  it('gives NVIDIA no feature switch', async () => {
    twoCards()
    writeFileSync(join(dir, 'wayland-two-cards.json'), JSON.stringify({ drew: 'nvidia' }))
    const { startWaylandHybrid } = await runner()
    startWaylandHybrid(dir)
    expect(electron.switches.has('enable-features')).toBe(false)
    expect(process.env['VK_DRIVER_FILES']).toBe('/usr/share/vulkan/icd.d/nvidia_icd.json')
  })

  it('records the card the graphics process drew on once the window shows', async () => {
    twoCards()
    const { startWaylandHybrid, attachWaylandHybrid, waylandHybridReading } = await runner()
    const { graphicsWindowShown } = await import('../guarded-run.js')
    startWaylandHybrid(dir)
    attachWaylandHybrid({ set: () => ({ ok: true }) as never, onChange: () => () => {} }, () => {}, electron.shell as never)
    graphicsWindowShown()
    await vi.waitFor(() => { expect(waylandHybridReading().drew).toBe('nvidia') })
    expect(record()['drew']).toBe('nvidia')
  })

  it('goes back to the plain way, and stays, after the graphics process died', async () => {
    twoCards()
    const first = await runner()
    first.startWaylandHybrid(dir)
    const { graphicsWindowPainted } = await import('../guarded-run.js')
    graphicsWindowPainted()
    // A kill from outside is not the graphics' doing (`isOrdinaryEnd`); a crash is.
    electron.on.get('child-process-gone')?.({}, { type: 'GPU', reason: 'killed' })
    expect(record()['revert']).toBeNull()
    electron.on.get('child-process-gone')?.({}, { type: 'GPU', reason: 'crashed' })
    expect(record()['revert']).toMatchObject({ why: 'gpu-crash' })

    for (let start = 0; start < 2; start++) {
      vi.resetModules()
      electron.switches.clear()
      for (const name of VARIABLES) delete process.env[name]
      const next = await runner()
      next.startWaylandHybrid(dir)
      expect(electron.switches.size).toBe(0)
      expect(process.env['VK_DRIVER_FILES']).toBeUndefined()
      expect(next.waylandHybridReading()).toMatchObject({ applied: false, why: 'turned-off', revert: { why: 'gpu-crash' } })
    }
  })

  it('does nothing when the person turned the setting off', async () => {
    twoCards()
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 2, values: { 'graphics.webgpuTwoCards': false } }))
    const { startWaylandHybrid, waylandHybridOffer } = await runner()
    startWaylandHybrid(dir)
    expect(electron.switches.size).toBe(0)
    expect(process.env['VK_DRIVER_FILES']).toBeUndefined()
    expect(waylandHybridOffer().offered).toBe(true)
  })
})

describe('a run anywhere else', () => {
  it.each([
    ['one card', () => { twoCards(); system.folders.set('/sys/class/drm', ['card1']) }],
    ['X11', () => { twoCards(); process.env['XDG_SESSION_TYPE'] = 'x11' }],
    ['Windows', () => { twoCards(); Object.defineProperty(process, 'platform', { value: 'win32' }) }],
    ['a Vulkan driver named by the person', () => { twoCards(); process.env['VK_ICD_FILENAMES'] = '/mine.json' }]
  ])('%s: no switch, no variable, no file, nothing offered', async (_name, arrange) => {
    mkdirSync(dir, { recursive: true })
    arrange()
    const before = process.env['VK_ICD_FILENAMES']
    const { startWaylandHybrid, waylandHybridOffer } = await runner()
    startWaylandHybrid(dir)
    expect(electron.switches.size).toBe(0)
    expect(electron.once.size).toBe(0)
    expect(process.env['VK_ICD_FILENAMES']).toBe(before)
    expect(process.env['VK_DRIVER_FILES']).toBeUndefined()
    expect(waylandHybridOffer().offered).toBe(false)
    expect(() => record()).toThrow()
  })
})
