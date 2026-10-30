// The account signer as a real utility process: it answers over its parent port, is sealed, holds no socket of the network
// kind, and a request it drops is bounded by the sender's own timer. Needs `node scripts/build-e2e.mjs` (the process is
// out/main/account-signer-host.js).
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-account-signer.test.ts
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { mnemonicToEntropy } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english'
import { bytesToHex } from '@noble/hashes/utils.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'

const HARDHAT = 'test test test test test test test test test test test junk'
/** The compressed public key at m/44'/60'/0'/0/0 of that phrase: Hardhat's account 0, whose private key the key vectors publish. */
const HARDHAT_KEY = '038318535b54105d4a7aae60c08fc45f9687181b4fdfc625bd1a753fa7397fed75'
const PATH = 'm/44\'/60\'/0\'/0/0'
const REPLY_DEADLINE_MS = 5_000

interface Reply { readonly type: string, readonly id?: number, readonly ok?: boolean, readonly sealed?: boolean, readonly reason?: string, readonly detail?: string, readonly result?: { readonly kind: string, readonly publicKey?: Record<string, number> } }
interface Held { readonly child: { postMessage: (message: unknown) => void, kill: () => boolean, pid?: number | undefined }, readonly replies: Array<Reply & { at: number }> }
type WithSigner = typeof globalThis & { __signerTest?: Held }

let app: ElectronApplication | undefined
const electron = (): ElectronApplication => {
  if (app === undefined) throw new Error('the app did not launch')
  return app
}

beforeAll(async () => {
  app = await launchElectron({ chrome: false })
})

afterAll(async () => {
  if (app !== undefined) {
    await app.evaluate(() => { (globalThis as WithSigner).__signerTest?.child.kill() })
    await closeElectronApp(app, APP_CLOSE_RACE_MS)
  }
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function fork (host: string): Promise<number> {
  return await electron().evaluate(async ({ utilityProcess }, file) => {
    const child = utilityProcess.fork(file, [], { serviceName: 'Orivon account signer', stdio: 'ignore' })
    const replies: Array<Reply & { at: number }> = []
    child.on('message', (message: Reply) => { replies.push({ ...message, at: Date.now() }) })
    ;(globalThis as WithSigner).__signerTest = { child, replies }
    await new Promise<void>((done) => child.once('spawn', () => { done() }))
    return child.pid ?? 0
  }, host)
}

/** Posts `message` and waits up to `ms` for the reply with `id` (or `ready`); the reply, and how long it took, or undefined when none came. */
async function ask (message: Record<string, unknown>, ms: number): Promise<{ reply: Reply | undefined, tookMs: number }> {
  return await electron().evaluate(async (_electron, arg) => {
    const held = (globalThis as WithSigner).__signerTest as Held
    const started = Date.now()
    const matches = (reply: Reply): boolean => arg.message['type'] === 'start' ? reply.type === 'ready' : reply.id === arg.message['id']
    held.child.postMessage(arg.message)
    while (!held.replies.some(matches) && Date.now() - started < arg.ms) await new Promise((done) => setTimeout(done, 10))
    const reply = held.replies.find(matches)
    return { reply, tookMs: (reply?.at ?? Date.now()) - started }
  }, { message, ms })
}

/** The sockets the process holds, each named by its kind from the operating system's tables: `unix`, or a network kind. */
function socketsOf (pid: number): string[] {
  const unix = readFileSync('/proc/net/unix', 'utf8')
  return readdirSync(`/proc/${String(pid)}/fd`).flatMap((fd) => {
    let link: string
    try { link = readlinkSync(`/proc/${String(pid)}/fd/${fd}`) } catch { return [] }
    const socket = /^socket:\[(\d+)\]$/.exec(link)
    if (socket === null) return []
    return [new RegExp(`\\s${socket[1] ?? ''}(?:\\s|$)`, 'm').test(unix) ? 'unix' : `network ${link}`]
  })
}

describe('the account signer process', () => {
  it('answers get-key over its port, is sealed, holds no network socket, and refuses what it was not unlocked for', async () => {
    const host = resolve('out/main/account-signer-host.js')
    expect(existsSync(host), 'run `node scripts/build-e2e.mjs` first').toBe(true)
    const pid = await fork(host)
    expect(pid).toBeGreaterThan(0)

    const ready = await ask({ type: 'start', config: {} }, REPLY_DEADLINE_MS)
    expect(ready.reply).toMatchObject({ type: 'ready', sealed: true })
    const getKey = { type: 'request', accountId: 'main', job: { kind: 'get-key', scheme: 'secp256k1-ecdsa', path: PATH } }
    expect((await ask({ ...getKey, id: 1 }, REPLY_DEADLINE_MS)).reply).toMatchObject({ ok: false, reason: 'locked' })

    const entropyHex = bytesToHex(mnemonicToEntropy(HARDHAT, wordlist))
    expect((await ask({ type: 'unlock', id: 2, accountId: 'main', entropyHex }, REPLY_DEADLINE_MS)).reply).toMatchObject({ ok: true, result: { kind: 'unlock' } })
    const key = await ask({ ...getKey, id: 3 }, REPLY_DEADLINE_MS)
    expect(bytesToHex(Uint8Array.from(Object.values(key.reply?.result?.publicKey ?? {})))).toBe(HARDHAT_KEY)
    expect(key.tookMs).toBeLessThan(REPLY_DEADLINE_MS)

    const digest = { kind: 'sign', scheme: 'secp256k1-ecdsa', path: PATH, payloadType: 'digest-ecdsa', payload: new Uint8Array(32), context: {} }
    expect((await ask({ type: 'request', id: 4, accountId: 'main', job: digest }, REPLY_DEADLINE_MS)).reply).toMatchObject({ ok: false, reason: 'path-not-served' })
    expect((await ask({ type: 'request', id: 5, accountId: 'main', job: { kind: 'get-key' } }, 500)).reply, 'a malformed request is dropped with no reply').toBeUndefined()

    if (process.platform === 'linux') {
      const sockets = socketsOf(pid)
      console.log(`[account signer] sockets: ${JSON.stringify(sockets)}; get-key ${String(key.tookMs)} ms`)
      expect(sockets.filter((kind) => kind !== 'unix')).toEqual([])
    }
  }, 60_000)
})
