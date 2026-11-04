import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allocateGroup, groupOf, indexOf } from '../../../wallet/address-groups.js'
import type { SubsystemContext } from '../../registry.js'
import { PHRASE_A, fakeKeyring, profileDir } from './keystore-support.js'

vi.mock('electron', () => ({ safeStorage: {} }))

const { createWalletSubsystem, walletKeystore, walletServices } = await import('../wallet-subsystem.js')
const { SignerSupervisor } = await import('../signer-supervisor.js')
const { walletHealth } = await import('../wallet-health.js')

function ctxFor (userData: string, privateSession: boolean): SubsystemContext {
  return { app: { getPath: () => userData }, privateSession } as unknown as SubsystemContext
}

/** A signer that is never forked: a run of the subsystem must not start a process of its own. */
const forks: string[] = []
const signer = (): InstanceType<typeof SignerSupervisor> => new SignerSupervisor({ fork: () => { forks.push('forked'); throw new Error('no process in a unit test') }, config: () => ({}), events: { down: () => undefined } })

const settled = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 50)) }

afterEach(() => { vi.restoreAllMocks(); forks.length = 0 })

describe('the wallet subsystem', () => {
  it('makes the first account in the profile folder without holding the start, and tells the health when it is done', async () => {
    const userData = profileDir()
    const heard: string[] = []
    const stop = walletHealth.onChange(() => { heard.push(walletHealth.account().status) })
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    expect(walletHealth.account().status).toBe('working')
    await subsystem.afterReady?.(ctxFor(userData, false))
    await settled()
    stop()
    expect(existsSync(join(userData, 'wallet', 'keystore.json'))).toBe(true)
    expect(walletKeystore()?.list()).toHaveLength(1)
    expect(walletHealth.account()).toEqual({ status: 'working' })
    expect(heard.at(-1)).toBe('working')
  })

  it('reports the card words when the computer has no keyring, and writes nothing', async () => {
    const userData = profileDir()
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring('basic_text'), testPhrase: () => undefined, signer })
    await subsystem.afterReady?.(ctxFor(userData, false))
    await settled()
    expect(walletHealth.account()).toEqual({ status: 'needs-setup', reason: 'no OS keyring' })
    expect(existsSync(join(userData, 'wallet'))).toBe(false)
  })

  it('in a private session reads no test phrase, makes nothing and has no card, even with a real keyring and a phrase set', async () => {
    const userData = profileDir()
    const testPhrase = vi.fn(() => PHRASE_A)
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase, signer })
    await subsystem.afterReady?.(ctxFor(userData, true))
    await settled()
    expect(testPhrase).not.toHaveBeenCalled()
    expect(walletKeystore()?.list()).toEqual([])
    expect(walletHealth.account()).toEqual({ status: 'working' })
    expect(existsSync(join(userData, 'wallet'))).toBe(false)
  })

  it('in a normal session gives a test build\'s phrase as an account in memory and no card', async () => {
    const userData = profileDir()
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring('basic_text'), testPhrase: () => PHRASE_A, signer })
    await subsystem.afterReady?.(ctxFor(userData, false))
    await settled()
    expect(walletKeystore()?.list()).toMatchObject([{ label: 'Main account', persisted: false }])
    expect(walletHealth.account()).toEqual({ status: 'working' })
    expect(existsSync(join(userData, 'wallet'))).toBe(false)
  })
})

describe('the wallet subsystem and the addresses a site is given', () => {
  const GROUP = { label: 'a site', codes: ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'] }

  it('never gives a private window\'s site the address the profile already gave another site', async () => {
    const home = profileDir()
    const normal = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    await normal.afterReady?.(ctxFor(home, false))
    const profile = walletServices()?.triage
    expect(profile?.edit((state) => allocateGroup(state, { id: 'shop', ...GROUP })).ok).toBe(true)
    const shop = indexOf(groupOf(profile?.state() as never, 'shop') as never, 'ETH_0_1')
    expect(shop).toBe(20)

    const privateRun = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    await privateRun.afterReady?.(ctxFor(profileDir(), true))
    const triage = walletServices()?.triage
    for (const id of ['tracker', 'forum', 'news']) expect(triage?.edit((state) => allocateGroup(state, { id, ...GROUP })).ok).toBe(true)
    const state = triage?.state()
    for (const code of GROUP.codes) {
      const indexes = ['tracker', 'forum', 'news'].map((id) => indexOf(groupOf(state as never, id) as never, code) ?? -1)
      expect(Math.min(...indexes), code).toBeGreaterThanOrEqual(2 ** 30)
      expect(new Set(indexes).size).toBe(3)
      expect(indexes).not.toContain(shop)
    }
    expect(indexOf(groupOf(state as never, 'main') as never, 'ETH_0_1'), 'the main address is the profile\'s').toBe(0)
  })
})

describe('the wallet subsystem and the signer', () => {
  const KEY_AT = { scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0' }

  it('forks nothing when it starts, and forks the signer the first time a key is asked for', async () => {
    const userData = profileDir()
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring('basic_text'), testPhrase: () => PHRASE_A, signer })
    await subsystem.afterReady?.(ctxFor(userData, false))
    await settled()
    expect(forks).toEqual([])
    const services = walletServices()
    expect(services?.signer.processInfo()).toBeUndefined()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const id = services?.keystore.list()[0]?.id ?? ''
    expect(await services?.account.accountGetKey(id, KEY_AT)).toEqual({ ok: false, reason: 'failed' })
    expect(forks).toEqual(['forked'])
  })

  it('keeps the signing log in the wallet folder, and in memory only in a private session', async () => {
    const userData = profileDir()
    const normal = createWalletSubsystem({ storage: () => fakeKeyring('basic_text'), testPhrase: () => PHRASE_A, signer })
    await normal.afterReady?.(ctxFor(userData, false))
    expect(walletServices()?.signingLog.persisted).toBe(true)
    const privateRun = createWalletSubsystem({ storage: () => fakeKeyring('basic_text'), testPhrase: () => PHRASE_A, signer })
    await privateRun.afterReady?.(ctxFor(userData, true))
    expect(walletServices()?.signingLog.persisted).toBe(false)
  })

  it('in a private session without the switch lists no account and forks nothing, though a keystore was lent', async () => {
    const home = profileDir()
    const lender = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    await lender.afterReady?.(ctxFor(home, false))
    await settled()
    expect(walletKeystore()?.list()).toHaveLength(1)

    const session = profileDir()
    const borrower = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    await borrower.afterReady?.({ ...ctxFor(session, true), privateKeystore: join(home, 'wallet', 'keystore.json') } as SubsystemContext)
    await settled()
    const account = walletServices()?.account
    expect(await account?.accountList()).toEqual([])
    expect(await account?.accountGetKey('anything', KEY_AT)).toEqual({ ok: false, reason: 'unknown-account' })
    expect(forks).toEqual([])
    expect(existsSync(join(session, 'wallet'))).toBe(false)
  })

  it('in a private session with the switch on lists the lent keystore\'s accounts and asks the signer for their keys, writing nothing', async () => {
    const home = profileDir()
    const lender = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    await lender.afterReady?.(ctxFor(home, false))
    await settled()
    const id = walletKeystore()?.list()[0]?.id ?? ''
    const file = join(home, 'wallet', 'keystore.json')
    const before = readFileSync(file, 'utf8')

    const session = profileDir()
    const borrower = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    const allowed = { app: { getPath: () => session }, privateSession: true, privateKeystore: file, integrations: { entries: () => [{ id: 'builtin:orivon-mnemonic' }], onChange: () => () => undefined } } as unknown as SubsystemContext
    await borrower.afterReady?.(allowed)
    await settled()
    expect(await walletServices()?.account.accountList()).toMatchObject([{ id, type: 'mnemonic', state: 'ready', providerOrigin: 'builtin' }])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await walletServices()?.account.accountGetKey(id, KEY_AT)).toEqual({ ok: false, reason: 'failed' })
    expect(forks).toEqual(['forked'])
    expect(existsSync(join(session, 'wallet'))).toBe(false)
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('in a private window this process opens for itself, lists the opening profile\'s accounts without being handed the file by hand', async () => {
    const { startLaunch } = await import('../../launch/start-launch.js')
    const { createSubsystemContext } = await import('../../registry.js')
    const home = profileDir()
    const lender = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
    await lender.afterReady?.(ctxFor(home, false))
    await settled()
    const id = walletKeystore()?.list()[0]?.id ?? ''

    const tmp = mkdtempSync(join(tmpdir(), 'orivon-wallet-tmp-'))
    let userData = home
    const app = { getPath: () => userData, setPath: (_name: string, path: string) => { userData = path }, exit: () => undefined, requestSingleInstanceLock: () => true, releaseSingleInstanceLock: () => undefined, isPackaged: true, getAppPath: () => '/app', commandLine: { hasSwitch: () => false } }
    const runtime = startLaunch(app as never, ['/opt/Orivon/orivon', '--new-private-window'], {}, '/opt/Orivon/orivon', tmp)
    try {
      expect(runtime?.launch.kind).toBe('private')
      const ctx = createSubsystemContext(app as never, runtime?.isPrivate === true, null, runtime?.launch.kind === 'private' ? runtime.launch.keystore : undefined)
      const entries = { entries: () => [{ id: 'builtin:orivon-mnemonic' }], onChange: () => () => undefined }
      const borrower = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined, signer })
      await borrower.afterReady?.(Object.create(ctx, { integrations: { value: entries } }) as SubsystemContext)
      await settled()
      expect(await walletServices()?.account.accountList()).toMatchObject([{ id, type: 'mnemonic', state: 'ready' }])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
