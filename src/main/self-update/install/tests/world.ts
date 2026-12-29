// A made-up install on a real temporary folder: its own key pair, a signed list, and a machine that records what it
// was asked to run.
import { generateKeyPairSync, createHash, sign } from 'node:crypto'
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SignedRelease } from '../../auto-update-types.js'
import { checkListWith } from '../list-check.js'
import { canCreateIn } from '../machine.js'
import type { Machine, RunResult } from '../machine.js'
import type { Facts } from '../place.js'

export const keys = generateKeyPairSync('ed25519')
export const otherKeys = generateKeyPairSync('ed25519')
export const check = checkListWith([keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()])

export const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex')

export function release (version: string, files: Record<string, string>, key = keys): SignedRelease {
  const listed = Object.entries(files).map(([name, data]) => ({ name, size: Buffer.byteLength(data), sha256: sha256(data) }))
  const list = Buffer.from(JSON.stringify({ format: 'orivon-update/1', version, files: listed }))
  return { version, files: listed, list, signature: sign(null, list, key.privateKey).toString('base64'), source: 'name' }
}

export interface Started { command: string, args: readonly string[], env?: NodeJS.ProcessEnv }

export interface FakeMachine extends Machine {
  readonly started: Started[]
  readonly ran: string[][]
  /** What was run while waiting, and the exit code to give it. */
  readonly registry: string[][]
  registryCode: number
}

export function fakeMachine (run: (command: string, args: readonly string[], cwd?: string) => RunResult | undefined = () => undefined): FakeMachine {
  const started: Started[] = []
  const ran: string[][] = []
  const registry: string[][] = []
  return {
    started,
    ran,
    registry,
    registryCode: 0,
    runSync (command, args) { registry.push([command, ...args]); return this.registryCode },
    exists: existsSync,
    canCreateIn,
    isWritableFile: (path) => { try { accessSync(path, constants.W_OK); return true } catch { return false } },
    run: async (command, args, cwd) => {
      ran.push([command, ...args])
      return run(command, args, cwd) ?? { code: 0, stdout: '', stderr: '' }
    },
    startDetached: (command, args, env) => { started.push({ command, args, ...(env === undefined ? {} : { env }) }); return process.pid },
    runsFrom: () => false,
    othersRunFrom: () => false
  }
}

export const temp = (): string => mkdtempSync(join(tmpdir(), 'orivon-install-'))

export interface World {
  readonly root: string
  readonly registry: string
  readonly profile: string
  readonly facts: Facts
  /** The AppImage, or the program of the other shapes. */
  readonly target: string
}

/** An AppImage install with `old` in it. */
export function appImageWorld (): World {
  const root = temp()
  const apps = join(root, 'apps')
  const registry = join(root, 'data')
  mkdirSync(apps)
  mkdirSync(registry)
  const target = join(apps, 'Orivon.AppImage')
  writeFileSync(target, 'old', { mode: 0o755 })
  return { root, registry, profile: registry, target, facts: { platform: 'linux', arch: 'x64', packaged: true, store: false, execPath: '/tmp/.mount/orivon', appImage: target } }
}

export function download (world: World, name: string, data: string): string {
  const path = join(world.root, name)
  writeFileSync(path, data)
  return path
}

export class FakeApp {
  readonly relaunched: { execPath: string, args: string[] }[] = []
  readonly exited: number[] = []
  quits = 0
  isPackaged = true
  private listeners: (() => void)[] = []
  constructor (private readonly version: string) {}
  getVersion = (): string => this.version
  on = (_event: 'will-quit', listener: () => void): void => { this.listeners.push(listener) }
  quit = (): void => { this.quits++; this.willQuit() }
  relaunch = (options: { execPath: string, args: string[] }): void => { this.relaunched.push(options) }
  exit = (code: number): void => { this.exited.push(code) }
  whenReady = async (): Promise<void> => {}
  willQuit (): void { for (const listener of this.listeners) listener() }
}
