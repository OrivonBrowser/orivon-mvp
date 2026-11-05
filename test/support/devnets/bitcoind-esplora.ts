// A Bitcoin regtest node with an Esplora explorer on loopback, for a test that must see a real chain: Blockstream's all-in-one image
// (bitcoind, electrs and the explorer's REST API) runs in a short-lived Docker container, so nothing stays installed. Opt-in: a
// spec asks `skipReason()` of ./anvil.js, the one place that decides. See README.md in this folder.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const DEFAULT_IMAGE = process.env['ORIVON_ESPLORA_IMAGE'] ?? 'blockstream/esplora:latest'
const CONTAINER_PORT = 80
const NAME_PREFIX = 'orivon-devnet-esplora'
/** Blocks of payments, each at every fee rate (satoshis per virtual byte), that the node's estimator needs to answer for the next block and the day. */
const FEE_ROUNDS = 12
const FEE_RATES = [2, 5, 10, 20]

export interface BitcoindEsplora {
  /** The explorer's REST API, `http://127.0.0.1:<port>/api`. */
  readonly api: string
  /** Mines `blocks` blocks to an address of the node's own wallet and answers their hashes. */
  mine: (blocks: number) => Promise<readonly string[]>
  /** Sends `sats` to `address` from the node's wallet and answers the transaction id (not yet mined). */
  fund: (address: string, sats: number) => Promise<string>
  /**
   * Gives the node the history a fee estimate is made from. A fresh regtest chain has none, so its explorer answers `/fee-estimates` with no
   * target at all, as a node that cannot estimate does. Mine past coinbase maturity (101 blocks) first; call it before the first read of the fees:
   * the explorer keeps an answer for a minute.
   */
  seedFees: () => Promise<void>
  /** `bitcoin-cli` in the container, for anything else. */
  cli: (...args: string[]) => Promise<string>
  /** Removes the container; safe to call twice. */
  stop: () => Promise<void>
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
  const name = `${NAME_PREFIX}-${String(process.pid)}-${randomBytes(3).toString('hex')}`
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
    // The image serves a regtest chain under /regtest/api; an older one served it under /api.
    let api = `http://127.0.0.1:${String(port)}/api`
    const cli = async (...args: string[]): Promise<string> => (await run('docker', ['exec', name, 'cli', ...args])).stdout.trim()
    await waitFor(async () => {
      for (const base of [`http://127.0.0.1:${String(port)}/regtest/api`, api]) {
        if ((await fetch(`${base}/blocks/tip/height`)).ok) {
          api = base
          return true
        }
      }
      return false
    }, options.readyTimeoutMs ?? 200_000, 'the explorer')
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
      seedFees: async () => {
        const payee = await cli('getnewaddress', '', 'bech32')
        for (let round = 0; round < FEE_ROUNDS; round += 1) {
          for (const rate of FEE_RATES) await cli('-named', 'sendtoaddress', `address=${payee}`, 'amount=0.0005', `fee_rate=${String(rate)}`)
          await cli('generatetoaddress', '1', miner)
        }
      },
      stop
    }
  } catch (error) {
    await stop()
    throw error
  }
}
