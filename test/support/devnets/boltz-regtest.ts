// A Boltz backend on a regtest chain with two Lightning nodes, for a test that must see a swap really paid: Boltz's own all-in-one regtest
// image runs bitcoind, the two nodes and the backend in one short-lived Docker container, so nothing stays installed. Heavy, and opt-in twice:
// a spec asks `skipReason()` of ./anvil.js for Docker and then `imageReason()` here. The image must serve the Boltz API on its port 9001
// next to the nodes, and no public image is known to do that: `boltz/regtest` (the digest in `NODES_ONLY_IMAGE`) starts only the chain and
// the Lightning nodes, with no backend, so the Boltz block is skipped until `ORIVON_BOLTZ_REGTEST_IMAGE` names one that does (*provisional*;
// a floating tag would make a run unrepeatable). The commands run in the
// container are the image's own helpers (`bitcoin-cli-sim-client`, `lncli-sim`), which are shell aliases there, hence `bash -ic`.
// See README.md in this folder.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'

const run = promisify(execFile)
const NAME_PREFIX = 'orivon-devnet-boltz'
/** The backend's REST API inside the container. */
const API_PORT = 9001

export interface BoltzRegtest {
  /** The Boltz API's origin, `http://127.0.0.1:<port>`: what a Boltz client's `endpoint` takes. */
  readonly api: string
  /** `bitcoin-cli` of the chain Boltz watches. */
  cli: (...args: string[]) => Promise<string>
  /** Mines `blocks` blocks on that chain. */
  mine: (blocks: number) => Promise<void>
  /** An invoice of `sats` made by the second Lightning node, which Boltz's own node can pay, and its payment hash. */
  invoice: (sats: number) => Promise<{ readonly invoice: string, readonly paymentHash: string }>
  /** The preimage the second node revealed for `paymentHash` once it was paid, or null while it was not. */
  preimageOf: (paymentHash: string) => Promise<string | null>
  /** Removes the container; safe to call twice. */
  stop: () => Promise<void>
}

/** The `boltz/regtest` image by the digest of its multi-platform index: Bitcoin, Elements, two Lightning implementations and no Boltz backend. */
export const NODES_ONLY_IMAGE = 'boltz/regtest@sha256:2477639181d3a546fa78316027c8f4bc00846910f2e8465c78c25c28436121b0'

/** Why the Boltz regtest cannot run now, or undefined: it needs an image that serves the Boltz API, named by the person running the spec. */
export function imageReason (): string | undefined {
  return process.env['ORIVON_BOLTZ_REGTEST_IMAGE'] === undefined ? `no public image serving the Boltz API is known: set ORIVON_BOLTZ_REGTEST_IMAGE to a pinned one (${NODES_ONLY_IMAGE} has the nodes only)` : undefined
}

async function waitFor (ready: () => Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await ready().catch(() => false)) return
    await new Promise<void>((resolve) => { setTimeout(resolve, 2000) })
  }
  throw new Error(`${what} did not come up in ${String(timeoutMs / 1000)} s`)
}

/** Starts the container and waits for the backend to answer the submarine pair. */
export async function startBoltzRegtest (options: { readonly image?: string, readonly readyTimeoutMs?: number } = {}): Promise<BoltzRegtest> {
  const image = options.image ?? process.env['ORIVON_BOLTZ_REGTEST_IMAGE']
  if (image === undefined) throw new Error(imageReason())
  const name = `${NAME_PREFIX}-${String(process.pid)}-${randomBytes(3).toString('hex')}`
  await run('docker', ['run', '-d', '--rm', '--name', name, '-p', `127.0.0.1::${String(API_PORT)}`, image])
  let stopped = false
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    await run('docker', ['rm', '-f', name]).catch(() => {})
  }
  try {
    const published = (await run('docker', ['port', name, String(API_PORT)])).stdout.trim().split('\n')[0] ?? ''
    const port = Number(published.slice(published.lastIndexOf(':') + 1))
    if (!Number.isInteger(port)) throw new Error(`no published port in ${published}`)
    const api = `http://127.0.0.1:${String(port)}`
    const inside = async (command: string): Promise<string> => (await run('docker', ['exec', name, 'bash', '-ic', command])).stdout.trim()
    const quoted = (args: readonly string[]): string => args.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(' ')
    await waitFor(async () => (await fetch(`${api}/v2/swap/submarine`)).ok, options.readyTimeoutMs ?? 300_000, 'the Boltz backend')
    const cli = async (...args: string[]): Promise<string> => await inside(`bitcoin-cli-sim-client ${quoted(args)}`)
    const miner = await cli('getnewaddress')
    return {
      api,
      cli,
      mine: async (blocks) => { await cli('generatetoaddress', String(blocks), miner) },
      async invoice (sats) {
        const made = JSON.parse(await inside(`lncli-sim 2 addinvoice --amt ${String(sats)}`)) as { payment_request?: string, r_hash?: string }
        if (made.payment_request === undefined || made.r_hash === undefined) throw new Error('the second node made no invoice')
        return { invoice: made.payment_request, paymentHash: Buffer.from(made.r_hash, 'base64').toString('hex') }
      },
      async preimageOf (paymentHash) {
        const found = JSON.parse(await inside(`lncli-sim 2 lookupinvoice ${paymentHash}`)) as { r_preimage?: string, state?: string }
        return found.state === 'SETTLED' && found.r_preimage !== undefined ? Buffer.from(found.r_preimage, 'base64').toString('hex') : null
      },
      stop
    }
  } catch (error) {
    await stop()
    throw error
  }
}
