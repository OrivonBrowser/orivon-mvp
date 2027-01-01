// The page of e2e-app-site-program-page.test.ts: it serves a program of the site what a page can serve one (a Unix socket
// path, an input device, files fetched when they are opened) and exposes each case on `window.siteProgramPageE2e`.

import { spawn } from 'child_process'
import type { Buffer } from 'buffer'
import type { DeviceDescription, FromDevice, ToDevice } from 'orivon-shim/wasix/kernel/input/protocol.js'
import { scripted } from 'orivon-shim/wasix/tests/support/page-script.js'

interface Result { readonly output: string, readonly errors: string, readonly code: number | null, readonly seen: readonly string[] }

/** Runs `url` to its end; `inPage` holds what the page serves it. */
async function run (url: string, args: readonly string[], env: Record<string, string>, inPage: object, seen: readonly string[]): Promise<Result> {
  const child = spawn(url, [...args], { env, inPage } as Parameters<typeof spawn>[2])
  let output = ''
  let errors = ''
  child.stdout?.on('data', (data: Buffer) => { output += data.toString() })
  child.stderr?.on('data', (data: Buffer) => { errors += data.toString() })
  child.on('error', (error: Error) => { errors += error.message })
  const code = await new Promise<number | null>((resolve) => { child.once('close', resolve) })
  return { output, errors, code, seen }
}

/** The page is the server of the program's socket path: it reads what the program draws from the program's own memory. */
async function sockets (sha256: string): Promise<Result> {
  const { server, seen } = scripted(() => false)
  const result = await run('/page-sockets.wasm', [], { ORIVON_MEMFD_OWN: '1' }, { sha256, sockets: [server.socket] }, seen)
  server.close()
  return result
}

const PAD: DeviceDescription = {
  name: 'A pad',
  bustype: 3,
  vendor: 0x045e,
  product: 0x028e,
  version: 0x0114,
  keys: [0x130, 0x131],
  axes: [{ code: 0, min: -32768, max: 32767, flat: 128 }],
  forceFeedback: [0x50]
}

/**
 * The page is a gamepad: pressed when the program asks for the first rumble; at the second, the button is released and it is
 * unplugged and plugged in again; at the third, the one that came back is pressed.
 */
async function device (sha256: string): Promise<Result> {
  const { port1, port2 } = new MessageChannel()
  const seen: string[] = []
  const send = (message: ToDevice): void => { port2.postMessage(message) }
  port2.onmessage = ({ data }: MessageEvent<FromDevice>) => {
    seen.push(data.type === 'rumble' ? `rumble ${String(data.strong)} ${String(data.weak)}` : data.type)
    if (data.type !== 'play') return
    if (data.count === 1) send({ type: 'report', events: Int32Array.of(1, 0x130, 1, 3, 0, 32767) })
    if (data.count === 3) send({ type: 'report', events: Int32Array.of(1, 0x131, 1) })
    if (data.count === 2) {
      send({ type: 'report', events: Int32Array.of(1, 0x130, 0) })
      send({ type: 'remove' })
      setTimeout(() => { send({ type: 'add', describe: PAD }) }, 200)
    }
  }
  const result = await run('/page-devices.wasm', [], {}, { sha256, devices: [{ path: '/dev/input/event0', joydev: '/dev/input/js0', port: port1, describe: PAD }] }, seen)
  port2.close()
  return result
}

/** What of `/data/` the page and its Workers asked the site for so far. */
const asked = (): string[] => performance.getEntriesByType('resource').map((entry) => new URL(entry.name).pathname).filter((path) => path.startsWith('/data/'))

;(globalThis as unknown as { siteProgramPageE2e: unknown }).siteProgramPageE2e = {
  sockets,
  device,
  files: async (sha256: string, folder: string, files: readonly object[]): Promise<Result> => {
    const result = await run('/later-files.wasm', [folder], {}, { sha256, files }, [])
    return { ...result, seen: asked() }
  }
}
