// The address of the router this computer sends everything else through, which NAT-PMP is asked at (UPnP finds its own). It is read from the system's
// routing table by the program each system ships for it, with fixed arguments, and only ever answers an IPv4 address on the local network.
// The three readers are pure over the text they are given.

import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { isLanAddress } from './lan.js'

/** The longest a routing-table program is given, and the most of its output that is read. */
const RUN_MS = 3000
const MAX_OUTPUT = 64 * 1024

/** `/proc/net/route`: the gateway of the default route with the lowest metric, from its little-endian hexadecimal form. */
export function gatewayFromProcRoute (table: string): string | undefined {
  let best: { readonly metric: number, readonly gateway: string } | undefined
  for (const line of table.split('\n').slice(1)) {
    const [, destination, gateway, flags, , , metric, mask] = line.trim().split(/\s+/u)
    if (destination !== '00000000' || mask !== '00000000' || gateway === undefined || !/^[0-9A-Fa-f]{8}$/u.test(gateway)) continue
    // RTF_UP and RTF_GATEWAY.
    if ((Number.parseInt(flags ?? '0', 16) & 3) !== 3) continue
    const value = Number.parseInt(metric ?? '0', 10)
    const bytes = gateway.match(/../gu)?.map((pair) => Number.parseInt(pair, 16)).reverse().join('.')
    if (bytes !== undefined && (best === undefined || value < best.metric)) best = { metric: value, gateway: bytes }
  }
  return best?.gateway
}

/** `route -n get default` (macOS and the BSDs): the line `gateway: 192.168.1.1`. */
export function gatewayFromRouteGet (output: string): string | undefined {
  return /^\s*gateway:\s*(\d{1,3}(?:\.\d{1,3}){3})\s*$/mu.exec(output)?.[1]
}

/** `route print -4 0.0.0.0` (Windows): the rows `0.0.0.0  0.0.0.0  <gateway>  <interface>  <metric>`, the lowest metric first. */
export function gatewayFromRoutePrint (output: string): string | undefined {
  let best: { readonly metric: number, readonly gateway: string } | undefined
  for (const line of output.split('\n')) {
    const match = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d{1,3}(?:\.\d{1,3}){3})\s+\d{1,3}(?:\.\d{1,3}){3}\s+(\d+)\s*$/u.exec(line)
    if (match === null) continue
    const metric = Number(match[2])
    if (best === undefined || metric < best.metric) best = { metric, gateway: match[1] ?? '' }
  }
  return best?.gateway
}

/** Windows's own routing-table program, by its full path: a bare name is looked for in the folder Orivon was started from first. */
export function windowsRouteProgram (env: NodeJS.ProcessEnv): string {
  return win32.join(env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'ROUTE.EXE')
}

function run (program: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(program, args, { timeout: RUN_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (error, stdout) => { resolve(error === null ? stdout : '') })
  })
}

/** The default gateway when it is a private IPv4 address on the local network, or undefined (none, another family, or a program that failed). */
export async function defaultGateway (platform: NodeJS.Platform = process.platform): Promise<string | undefined> {
  let found: string | undefined
  if (platform === 'linux') found = gatewayFromProcRoute(await readFile('/proc/net/route', 'utf8').catch(() => ''))
  else if (platform === 'darwin') found = gatewayFromRouteGet(await run('/sbin/route', ['-n', 'get', 'default']))
  else if (platform === 'win32') found = gatewayFromRoutePrint(await run(windowsRouteProgram(process.env), ['print', '-4', '0.0.0.0']))
  return found !== undefined && isLanAddress(found) ? found : undefined
}
