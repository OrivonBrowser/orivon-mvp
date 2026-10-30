import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { PHRASE_A, fakeKeyring, profileDir } from './keystore-support.js'

vi.mock('electron', () => ({ safeStorage: {} }))

const { createWalletSubsystem, walletKeystore } = await import('../wallet-subsystem.js')
const { walletHealth } = await import('../wallet-health.js')

function ctxFor (userData: string, privateSession: boolean): SubsystemContext {
  return { app: { getPath: () => userData }, privateSession } as unknown as SubsystemContext
}

const settled = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 50)) }

afterEach(() => { vi.restoreAllMocks() })

describe('the wallet subsystem', () => {
  it('makes the first account in the profile folder without holding the start, and tells the health when it is done', async () => {
    const userData = profileDir()
    const heard: string[] = []
    const stop = walletHealth.onChange(() => { heard.push(walletHealth.account().status) })
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase: () => undefined })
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
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring('basic_text'), testPhrase: () => undefined })
    await subsystem.afterReady?.(ctxFor(userData, false))
    await settled()
    expect(walletHealth.account()).toEqual({ status: 'needs-setup', reason: 'no OS keyring' })
    expect(existsSync(join(userData, 'wallet'))).toBe(false)
  })

  it('in a private session reads no test phrase, makes nothing and has no card, even with a real keyring and a phrase set', async () => {
    const userData = profileDir()
    const testPhrase = vi.fn(() => PHRASE_A)
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring(), testPhrase })
    await subsystem.afterReady?.(ctxFor(userData, true))
    await settled()
    expect(testPhrase).not.toHaveBeenCalled()
    expect(walletKeystore()?.list()).toEqual([])
    expect(walletHealth.account()).toEqual({ status: 'working' })
    expect(existsSync(join(userData, 'wallet'))).toBe(false)
  })

  it('in a normal session gives a test build\'s phrase as an account in memory and no card', async () => {
    const userData = profileDir()
    const subsystem = createWalletSubsystem({ storage: () => fakeKeyring('basic_text'), testPhrase: () => PHRASE_A })
    await subsystem.afterReady?.(ctxFor(userData, false))
    await settled()
    expect(walletKeystore()?.list()).toMatchObject([{ label: 'Main account', persisted: false }])
    expect(walletHealth.account()).toEqual({ status: 'working' })
    expect(existsSync(join(userData, 'wallet'))).toBe(false)
  })
})
