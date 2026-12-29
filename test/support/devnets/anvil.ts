// Foundry's anvil in a Docker container: one Ethereum node on loopback that mines every transaction at once. README.md says when to use it
// and how to run a spec that does. Everything here is the spec's side: the browser under test sees only the URL, as it sees any node.

import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** The image anvil runs from; a spec that must repeat a run exactly names a version. */
export const ANVIL_IMAGE = process.env['ORIVON_ANVIL_IMAGE'] ?? 'ghcr.io/foundry-rs/foundry:stable'

/** The first two accounts of anvil's default mnemonic: public constants, funded with 10 000 ETH on every anvil. */
export const ANVIL_ACCOUNTS = [
  { address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', privateKey: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' },
  { address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', privateKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' }
] as const

/** The container's name prefix, so a crashed run's container is found by `docker ps --filter name=orivon-devnet`. */
const NAME_PREFIX = 'orivon-devnet-anvil'
const START_TIMEOUT_MS = 60_000

/**
 * Why a devnet spec does not run here, or undefined when it can: it is opt-in (`ORIVON_DEVNETS=1`, since it starts a container and
 * may pull an image), and it needs a Docker daemon the user can reach. The one place that decides, so every skip says the same.
 */
export function skipReason (): string | undefined {
  if (process.env['ORIVON_DEVNETS'] !== '1') return 'a devnet spec is opt-in: set ORIVON_DEVNETS=1 to run it (it starts a Docker container)'
  try {
    execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], { stdio: 'pipe', timeout: 15_000 })
    return undefined
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    return missing ? 'Docker is not installed (no `docker` command)' : 'Docker is installed but its daemon is not reachable (`docker info` failed)'
  }
}

export interface RunningAnvil {
  /** `http://127.0.0.1:<port>`, the origin `ORIVON_TEST_ETH_RPC` takes. */
  readonly url: string
  readonly chainId: number
  /** Stops and removes the container. */
  close: () => Promise<void>
}

export interface AnvilOptions {
  readonly chainId?: number
  /** A live chain's JSON-RPC address to fork from: its state is read on demand, so the spec reaches that server too. */
  readonly forkUrl?: string
}

async function rpc (url: string, method: string): Promise<unknown> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }), signal: AbortSignal.timeout(2_000) })
  return ((await response.json()) as { result?: unknown }).result
}

/** Starts anvil and returns when it answers. Throws, naming the container's log, when it does not within a minute. */
export async function startAnvil (options: AnvilOptions = {}): Promise<RunningAnvil> {
  const chainId = options.chainId ?? 31337
  // The command is one string for the image's shell, so an address that is not plain is refused rather than quoted.
  if (options.forkUrl !== undefined && !/^https?:\/\/[\w.:/%-]+$/.test(options.forkUrl)) throw new Error('forkUrl must be a plain http(s) address')
  const name = `${NAME_PREFIX}-${String(process.pid)}-${randomBytes(3).toString('hex')}`
  // The image's entrypoint is a shell: the command is one string.
  const command = `anvil --host 0.0.0.0 --chain-id ${String(chainId)} --silent${options.forkUrl === undefined ? '' : ` --fork-url ${options.forkUrl}`}`
  await run('docker', ['run', '--detach', '--rm', '--name', name, '--publish', '127.0.0.1::8545', ANVIL_IMAGE, command], { timeout: 10 * 60_000 })
  const close = async (): Promise<void> => {
    await run('docker', ['rm', '--force', name]).catch(() => {})
  }
  try {
    const { stdout } = await run('docker', ['port', name, '8545/tcp'])
    const port = /127\.0\.0\.1:(\d+)/.exec(stdout)?.[1]
    if (port === undefined) throw new Error(`docker published no loopback port for ${name}: ${stdout.trim()}`)
    const url = `http://127.0.0.1:${port}`
    const deadline = Date.now() + START_TIMEOUT_MS
    while (Date.now() < deadline) {
      try {
        if (await rpc(url, 'eth_chainId') === `0x${chainId.toString(16)}`) return { url, chainId, close }
      } catch {
        // Not listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    const { stdout: out, stderr } = await run('docker', ['logs', '--tail', '20', name]).catch(() => ({ stdout: '', stderr: '' }))
    throw new Error(`anvil did not answer within ${String(START_TIMEOUT_MS / 1000)} s; its log: ${`${out}${stderr}`.trim()}`)
  } catch (error) {
    await close()
    throw error
  }
}
