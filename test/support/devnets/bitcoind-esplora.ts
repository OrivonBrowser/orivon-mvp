// A Bitcoin regtest node with an Esplora explorer on loopback, for a test that must see a real chain: Blockstream's all-in-one image
// (bitcoind, electrs and the explorer's REST API) runs in a short-lived Docker container, so nothing stays installed. Opt-in: the
// callers run only with ORIVON_DEVNETS=1 and Docker present. See README.md in this folder.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const DEFAULT_IMAGE = process.env['ORIVON_ESPLORA_IMAGE'] ?? 'blockstream/esplora:latest'
const CONTAINER_PORT = 80

export interface BitcoindEsplora {
  /** The explorer's REST API, `http://127.0.0.1:<port>/api`. */
  readonly api: string
  /** Mines `blocks` blocks to an address of the node's own wallet and answers their hashes. */
  mine: (blocks: number) => Promise<readonly string[]>
  /** Sends `sats` to `address` from the node's wallet and answers the transaction id (not yet mined). */
  fund: (address: string, sats: number) => Promise<string>
  /** `bitcoin-cli` in the container, for anything else. */
  cli: (...args: string[]) => Promise<string>
  /** Removes the container; safe to call twice. */
  stop: () => Promise<void>
}

/** True when Docker answers and the devnets were asked for, else the reason they cannot run here. */
export async function bitcoindEsploraAvailable (): Promise<true | string> {
  if (process.env['ORIVON_DEVNETS'] !== '1') return 'set ORIVON_DEVNETS=1 to run the devnets'
  try {
    await run('docker', ['version', '--format', '{{.Server.Version}}'])
    return true
  } catch {
    return 'Docker does not answer'
  }
}

async function waitFor (ready: () => Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await ready().catch(() => false)) return
    await new Promise<void>((resolve) => { setTimeout(resolve, 1000) })
  }
  throw new Error(`${what} did not come up in ${String(timeoutMs / 1000)} s`)
}

/** Starts the container and waits for the explorer to answer its tip. */
export async function startBitcoindEsplora (options: { readonly image?: string, readonly readyTimeoutMs?: number } = {}): Promise<BitcoindEsplora> {
  const name = `orivon-esplora-${randomBytes(4).toString('hex')}`
  await run('docker', ['run', '-d', '--rm', '--name', name, '-p', `127.0.0.1::${String(CONTAINER_PORT)}`, options.image ?? DEFAULT_IMAGE, 'bash', '-c', '/srv/explorer/run.sh bitcoin-regtest explorer'])
  let stopped = false
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    await run('docker', ['rm', '-f', name]).catch(() => {})
  }
  try {
    const published = (await run('docker', ['port', name, String(CONTAINER_PORT)])).stdout.trim().split('\n')[0] ?? ''
    const port = Number(published.slice(published.lastIndexOf(':') + 1))
    if (!Number.isInteger(port)) throw new Error(`no published port in ${published}`)
    const api = `http://127.0.0.1:${String(port)}/api`
    const cli = async (...args: string[]): Promise<string> => (await run('docker', ['exec', name, 'cli', ...args])).stdout.trim()
    await waitFor(async () => (await fetch(`${api}/blocks/tip/height`)).ok, options.readyTimeoutMs ?? 120_000, 'the explorer')
    await cli('createwallet', 'devnet').catch(() => cli('loadwallet', 'devnet'))
    const miner = await cli('getnewaddress')
    return {
      api,
      cli,
      mine: async (blocks) => {
        const hashes = JSON.parse(await cli('generatetoaddress', String(blocks), miner)) as string[]
        const tip = (await fetch(`${api}/blocks/tip/height`).then(async (response) => await response.text())).trim()
        await waitFor(async () => (await fetch(`${api}/block/${hashes.at(-1) as string}`)).ok, 60_000, `block ${tip}`)
        return hashes
      },
      fund: async (address, sats) => await cli('sendtoaddress', address, (sats / 100_000_000).toFixed(8)),
      stop
    }
  } catch (error) {
    await stop()
    throw error
  }
}
