// A Ledger Nano X in software for a spec: Speculos running Ledger's Ethereum app in a Docker container, behind a virtual USB device that
// answers like the real one. README.md says when to use it and how to run a spec that does.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { startVirtualHidDevice, virtualHidAvailable } from '../virtual-hid/index.ts'
import type { VirtualHidDevice } from '../virtual-hid/index.ts'
import { ensureEthereumApp } from './build-app.ts'

const run = promisify(execFile)
const HERE = dirname(fileURLToPath(import.meta.url))
export const SPECULOS_IMAGE = process.env['ORIVON_SPECULOS_IMAGE'] ?? 'ghcr.io/ledgerhq/speculos'
/** Where the Nano X plugs in as, as a real one does: Ledger's vendor id and the Nano X's product id. */
export const NANO_X_USB = { vendorId: 0x2c97, productId: 0x4011, name: 'Nano X' } as const
/** The first address of Speculos' seed. Its recovery phrase is published with Speculos: never send it a coin. */
export const SEED_ADDRESS = '0xDad77910DbDFdE764fC21FCD4E74D71bBACA6D8D'
const APDU_PORT = 9999
const API_PORT = 5000
const READY_TIMEOUT_MS = 40_000

export type Button = 'left' | 'right' | 'both'

export interface RunningSpeculos {
  readonly name: string
  /** The container's address on Docker's bridge, which is reachable from the host and from a run's private network namespace alike. */
  readonly address: string
  /** `<address>:<port>`: where the responder sends APDUs. */
  readonly apdu: string
  /** Presses and releases a button of the Nano X. What was on the screen is forgotten first, so `screen()` after it reads the screen the press led to. */
  press: (button: Button) => Promise<void>
  /** The lines of text the app drew since the last press, in the order it drew them; the home screen's two lines until the first press. */
  screen: () => Promise<string[]>
  /** The container's output so far. */
  logs: () => Promise<string>
  /** Stops and removes the container; safe to call twice. */
  stop: () => Promise<void>
}

/** True when a Nano X can be had here, else the reason it cannot: it needs what a virtual USB device needs. */
export async function speculosAvailable (): Promise<true | string> {
  return await virtualHidAvailable()
}

async function ensureImage (image: string): Promise<void> {
  try {
    await run('docker', ['image', 'inspect', image], { timeout: 15_000 })
  } catch {
    await run('docker', ['pull', '-q', image], { timeout: 600_000 })
  }
}

async function containerAddress (name: string): Promise<string> {
  const { stdout } = await run('docker', ['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}', name], { timeout: 15_000 })
  const [address] = stdout.trim().split(/\s+/)
  if (address === undefined || address === '') throw new Error(`Speculos "${name}" has no address on a Docker network`)
  return address
}

async function waitUntilReady (api: string, name: string): Promise<void> {
  const end = Date.now() + READY_TIMEOUT_MS
  let last = 'no answer'
  while (Date.now() < end) {
    try {
      const response = await fetch(`${api}/events`, { signal: AbortSignal.timeout(2_000) })
      if (response.ok) return
      last = `HTTP ${String(response.status)}`
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise((done) => setTimeout(done, 300))
  }
  const { stdout, stderr } = await run('docker', ['logs', '--tail', '30', name], { timeout: 15_000 }).catch(() => ({ stdout: '', stderr: '' }))
  throw new Error(`Speculos did not answer within ${String(READY_TIMEOUT_MS)} ms (${last}):\n${stdout}${stderr}`)
}

/** Starts Speculos with the Nano X's Ethereum app. Builds the app the first time (build-app.ts) and pulls the image if it is missing. */
export async function startSpeculos (options: { readonly elf?: string } = {}): Promise<RunningSpeculos> {
  const elf = options.elf ?? await ensureEthereumApp()
  await ensureImage(SPECULOS_IMAGE)
  const name = `orivon-speculos-test-${String(process.pid)}-${randomBytes(4).toString('hex')}`
  const elfFile = resolve(elf)
  await run('docker', [
    'run', '-d', '--rm', '--name', name, '--label', 'orivon-speculos-test=1',
    '-v', `${dirname(elfFile)}:/apps:ro`,
    '--entrypoint', 'timeout', SPECULOS_IMAGE, '1800', 'python', './speculos.py', '--model', 'nanox', `/apps/${basename(elfFile)}`,
    '--display', 'headless', '--apdu-port', String(APDU_PORT), '--api-port', String(API_PORT)
  ], { timeout: 60_000 })
  let stopped = false
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    await run('docker', ['rm', '-f', name], { timeout: 30_000 }).catch(() => {})
  }
  try {
    const address = await containerAddress(name)
    const api = `http://${address}:${String(API_PORT)}`
    await waitUntilReady(api, name)
    return {
      name,
      address,
      apdu: `${address}:${String(APDU_PORT)}`,
      press: async (button) => {
        await fetch(`${api}/events`, { method: 'DELETE', signal: AbortSignal.timeout(10_000) })
        const response = await fetch(`${api}/button/${button}`, { method: 'POST', body: JSON.stringify({ action: 'press-and-release' }), signal: AbortSignal.timeout(10_000) })
        if (!response.ok) throw new Error(`Speculos refused the ${button} button: HTTP ${String(response.status)}`)
      },
      screen: async () => {
        const response = await fetch(`${api}/events`, { signal: AbortSignal.timeout(10_000) })
        const { events } = await response.json() as { events: Array<{ text: string }> }
        return events.map((event) => event.text)
      },
      logs: async () => {
        const { stdout, stderr } = await run('docker', ['logs', name], { timeout: 15_000 }).catch(() => ({ stdout: '', stderr: '' }))
        return `${stdout}${stderr}`
      },
      stop
    }
  } catch (error) {
    await stop()
    throw error
  }
}

const SETTLE_MS = 200
const delay = async (ms: number): Promise<void> => { await new Promise((done) => setTimeout(done, ms)) }

/** The screen once it has stopped changing: the app draws a screen's lines one after the other. */
async function settledScreen (speculos: RunningSpeculos, deadline: number, settleMs: number, ready: (lines: string[]) => boolean): Promise<string[]> {
  let before: string[] | undefined
  while (Date.now() < deadline) {
    const lines = await speculos.screen()
    if (ready(lines) && before !== undefined && lines.join('\n') === before.join('\n')) return lines
    before = lines
    await delay(settleMs)
  }
  throw new Error(`the Nano X showed nothing to answer within the time given; it last showed: ${JSON.stringify(before)}`)
}

/**
 * Answers what a signature draws on the Nano X, the way a person does: right button through the review screens, then both buttons on the
 * screen that says `Sign ...` (approve) or `Reject ...` (reject). Returns each screen it read, in order. Start it after the signature was asked for.
 */
export async function review (speculos: RunningSpeculos, answer: 'approve' | 'reject', options: { readonly timeoutMs?: number, readonly settleMs?: number } = {}): Promise<string[][]> {
  const deadline = Date.now() + (options.timeoutMs ?? 90_000)
  const settleMs = options.settleMs ?? SETTLE_MS
  const seen: string[][] = [await settledScreen(speculos, deadline, settleMs, (lines) => lines.some((line) => /^Review\b/.test(line)))]
  const wanted = answer === 'approve' ? /^Sign\b/ : /^Reject\b/
  for (let step = 0; step < 40; step++) {
    const lines = seen[seen.length - 1] ?? []
    if (lines.length === 1 && wanted.test(lines[0] ?? '')) {
      await speculos.press('both')
      return seen
    }
    await speculos.press('right')
    seen.push(await settledScreen(speculos, deadline, settleMs, (next) => next.length > 0))
  }
  throw new Error(`no screen to ${answer} within 40 presses; the screens were ${JSON.stringify(seen)}`)
}

export interface EmulatedNanoX {
  readonly speculos: RunningSpeculos
  readonly device: VirtualHidDevice
  /** Unplugs the device and removes the container; safe to call twice. */
  stop: () => Promise<void>
}

/** What `EmulatedNanoX.stop` may take: the device's container and Speculos' are each given 30 s to go. A hook that stops one needs this, past vitest's default 10 s. */
export const NANO_STOP_MS = 60_000

/**
 * A Nano X on this machine's USB bus: a virtual device whose every report goes to the Ethereum app in Speculos, so a browser sees the
 * hardware it would see with a real one. `serial` tells two of them apart. Stop it in a `finally`.
 */
export async function plugEmulatedNanoX (options: { readonly serial?: string, readonly elf?: string } = {}): Promise<EmulatedNanoX> {
  const speculos = await startSpeculos(options.elf === undefined ? {} : { elf: options.elf })
  try {
    const device = await startVirtualHidDevice({
      ...NANO_X_USB,
      serial: options.serial ?? '0001',
      responder: resolve(HERE, 'responder.ts'),
      env: { ORIVON_SPECULOS_APDU: speculos.apdu },
      lifetimeS: 1800
    })
    let stopped = false
    return {
      speculos,
      device,
      stop: async () => {
        if (stopped) return
        stopped = true
        await device.stop().catch(() => {})
        await speculos.stop()
      }
    }
  } catch (error) {
    await speculos.stop()
    throw error
  }
}
