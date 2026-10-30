// The built-in Account as the shell starts it: no signer process until the first signature; a key, a signature and a
// refusal that come from the process; and a private window that signs only from the profile that opened it, read-only,
// and only when the Account's Allow in private windows switch is on.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-account-signer-wired.test.ts
import { existsSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { accountSource } from '../../src/main/wallet/builtins.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { seedInstalled } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'

const ACCOUNT_ID = 'builtin:orivon-mnemonic'
const HARDHAT_KEY = '038318535b54105d4a7aae60c08fc45f9687181b4fdfc625bd1a753fa7397fed75'
const ETH_PATH = 'm/44\'/60\'/0\'/0/0'
const FAKE_KEYRING = { ORIVON_TEST_PASSWORD_KEYRING: '1' }
const NO_TEST_PHRASE = { ORIVON_TEST_WALLET_MNEMONIC: '' }
const ABSENCE_SETTLE_MS = 3_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  accounts: () => Array<{ id: string }>
  outcome: () => { kind: string } | undefined
  signer: () => { pid: number | undefined, startedAt: number } | undefined
  account: {
    accountList: () => Promise<Array<{ id: string, label: string, state: string }>>
    accountGetKey: (id: string, request: { scheme: string, path: string }) => Promise<{ ok: boolean, reason?: string, publicKey?: Uint8Array }>
    accountOperate: (id: string, request: { scheme: string, path: string, payloadType: string, payload: Uint8Array, context: Record<string, string> }) => Promise<{ ok: boolean, reason?: string, signature?: Uint8Array }>
  }
}
type WithHook = typeof globalThis & { __orivonDevWallet?: Hook }
interface Outcome { ok: boolean, reason?: string, hex?: string }

const outcomeKind = async (app: ElectronApplication): Promise<string | undefined> => await app.evaluate(() => (globalThis as WithHook).__orivonDevWallet?.outcome()?.kind)
const signerPid = async (app: ElectronApplication): Promise<number | undefined | null> =>
  await app.evaluate(() => { const info = (globalThis as WithHook).__orivonDevWallet?.signer(); return info === undefined ? null : info.pid })
const listed = async (app: ElectronApplication): Promise<Array<{ id: string, label: string, state: string }>> =>
  await app.evaluate(async () => await ((globalThis as WithHook).__orivonDevWallet as Hook).account.accountList())

const keyAt = async (app: ElectronApplication, id: string, scheme: string, path: string): Promise<Outcome> =>
  await app.evaluate(async (_electron, arg) => {
    const hook = (globalThis as WithHook).__orivonDevWallet as Hook
    const result = await hook.account.accountGetKey(arg.id, { scheme: arg.scheme, path: arg.path })
    return { ok: result.ok, ...(result.reason === undefined ? {} : { reason: result.reason }), ...(result.publicKey === undefined ? {} : { hex: Array.from(result.publicKey, (byte) => byte.toString(16).padStart(2, '0')).join('') }) }
  }, { id, scheme, path })

const signAt = async (app: ElectronApplication, id: string, scheme: string, path: string, payloadType: string, payload: number[]): Promise<Outcome> =>
  await app.evaluate(async (_electron, arg) => {
    const hook = (globalThis as WithHook).__orivonDevWallet as Hook
    const result = await hook.account.accountOperate(arg.id, { scheme: arg.scheme, path: arg.path, payloadType: arg.payloadType, payload: Uint8Array.from(arg.payload), context: {} })
    return { ok: result.ok, ...(result.reason === undefined ? {} : { reason: result.reason }), ...(result.signature === undefined ? {} : { hex: String(result.signature.length) }) }
  }, { id, scheme, path, payloadType, payload })

/** The kinds of socket a process holds, from its descriptors and the system's unix socket table. */
function socketKinds (pid: number): string[] {
  const unix = readFileSync('/proc/net/unix', 'utf8')
  return readdirSync(`/proc/${String(pid)}/fd`).flatMap((fd) => {
    let link: string
    try { link = readlinkSync(`/proc/${String(pid)}/fd/${fd}`) } catch { return [] }
    const socket = /^socket:\[(\d+)\]$/.exec(link)
    if (socket === null) return []
    return [new RegExp(`\\s${socket[1] ?? ''}(?:\\s|$)`, 'm').test(unix) ? 'unix' : `network ${link}`]
  })
}

const seedAccountRow = (privateWindows: boolean) => (dir: string): void => { seedInstalled(dir, [], privateWindows ? [ACCOUNT_ID] : [], accountSource()) }
const keystoreIn = (dir: string): string => join(dir, 'wallet', 'keystore.json')

it('starts no signer until the first signature, then keys, signs and refuses from the process, which holds no network socket', async () => {
  const { app } = await launchShell()
  try {
    expect(await waitFor(async () => (await outcomeKind(app)) !== undefined)).toBe(true)
    expect(await signerPid(app)).toBeNull()
    const accounts = await listed(app)
    expect(accounts).toHaveLength(1)
    const id = accounts[0]?.id ?? ''
    expect(await signerPid(app), 'listing an account needs no process').toBeNull()

    const key = await keyAt(app, id, 'secp256k1-ecdsa', ETH_PATH)
    expect(key).toEqual({ ok: true, hex: HARDHAT_KEY })
    const pid = await signerPid(app)
    expect(typeof pid).toBe('number')

    const personal = [2, ...Buffer.from('hello')]
    expect(await signAt(app, id, 'secp256k1-ecdsa', ETH_PATH, 'eth-personal-message', personal)).toEqual({ ok: true, hex: '65' })
    const digest = Array.from({ length: 32 }, () => 7)
    expect(await signAt(app, id, 'secp256k1-ecdsa', ETH_PATH, 'digest-ecdsa', digest)).toMatchObject({ ok: false, reason: 'path-not-served' })
    expect(await signAt(app, id, 'secp256k1-ecdsa', 'm/9\'/0\'/0\'', 'digest-ecdsa', digest)).toEqual({ ok: true, hex: '65' })
    expect(await signAt(app, id, 'secp256k1-ecdsa', ETH_PATH, 'btc-psbt', [1, 2, 3])).toMatchObject({ ok: false })
    expect(await signerPid(app), 'one process served all of it').toBe(pid)

    if (process.platform === 'linux' && typeof pid === 'number') {
      const kinds = socketKinds(pid)
      expect(kinds.filter((kind) => kind !== 'unix')).toEqual([])
    }
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('in a private window signs from the lent keystore only when the Account is allowed there, and writes nothing', async () => {
  const live = await launchShell({ env: { ...NO_TEST_PHRASE, ...FAKE_KEYRING }, seedProfile: seedAccountRow(true) })
  let home = ''
  let id = ''
  let key = ''
  try {
    home = profileDirOf(live.app) ?? ''
    expect(await waitFor(async () => (await outcomeKind(live.app)) === 'created')).toBe(true)
    id = (await listed(live.app))[0]?.id ?? ''
    const got = await keyAt(live.app, id, 'secp256k1-ecdsa', ETH_PATH)
    expect(got.ok).toBe(true)
    key = got.hex ?? ''
    expect(key).toHaveLength(66)
  } finally {
    await closeElectron(live.app, { keepProfile: true })
  }
  const lent = keystoreIn(home)
  const before = readFileSync(lent, 'utf8')
  const args = ['--orivon-private', `--orivon-private-keystore=${lent}`]

  const on = await launchShell({ args, reuseProfile: home, env: { ...NO_TEST_PHRASE, ...FAKE_KEYRING } })
  try {
    expect(await waitFor(async () => (await outcomeKind(on.app)) === 'private')).toBe(true)
    expect((await listed(on.app)).map((account) => account.id)).toEqual([id])
    expect(await signerPid(on.app)).toBeNull()
    expect(await keyAt(on.app, id, 'secp256k1-ecdsa', ETH_PATH)).toEqual({ ok: true, hex: key })
    expect(typeof await signerPid(on.app)).toBe('number')
    await delay(ABSENCE_SETTLE_MS)
    expect(readFileSync(lent, 'utf8')).toBe(before)
    expect(existsSync(join(await on.app.evaluate(({ app }) => app.getPath('userData')), 'wallet'))).toBe(false)
    expect(mainOutput(on.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(on.app, { keepProfile: true })
  }

  expect(createIntegrationsService({ userData: home, privateSession: false, log: () => {} }).setPrivateWindows(ACCOUNT_ID, false).ok).toBe(true)
  const off = await launchShell({ args, reuseProfile: home, env: { ...NO_TEST_PHRASE, ...FAKE_KEYRING } })
  try {
    expect(await waitFor(async () => (await outcomeKind(off.app)) === 'private')).toBe(true)
    expect(await listed(off.app)).toEqual([])
    expect(await keyAt(off.app, id, 'secp256k1-ecdsa', ETH_PATH)).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await signerPid(off.app), 'with the switch off no process is started').toBeNull()
    expect(readFileSync(lent, 'utf8')).toBe(before)
  } finally {
    await closeElectron(off.app, { keepProfile: true })
  }
  rmSync(home, { recursive: true, force: true })
}, QA_TEST_TIMEOUT_MS * 3)
