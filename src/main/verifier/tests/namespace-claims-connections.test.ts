import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { SessionHookInputs } from '../session-hooks.js'
import { installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'

vi.mock('electron', () => ({ webContents: {} }))
vi.useFakeTimers()

const { claimNamespacesFrom } = await import('../namespace-claims.js')
const { installCertificateCheck } = await import('../session-hooks.js')

const rows = (...namespaces: string[]): IntegrationEntry[] => [...seeded(...namespaces.map((namespace) => installed(resolverDeclaration(`r${namespace.slice(1)}`, [namespace]), namespace)))]

describe('the claim the browser follows', () => {
  it('ends the open connections of a session the certificate check is on when a resolver for a new namespace is installed', async () => {
    const closed = vi.fn(async () => {})
    const session = { setCertificateVerifyProc: () => {}, closeAllConnections: closed } as unknown as Session
    const inputs: SessionHookInputs = { fingerprint: () => undefined, hostDown: () => undefined, hostAsleep: () => false, startHost: () => {}, listeningGate: {} as SessionHookInputs['listeningGate'] }
    installCertificateCheck(session, inputs)
    const listeners = new Set<() => void>()
    let entries: IntegrationEntry[] = rows('.fixturens')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    claimNamespacesFrom({ entries: () => entries, revocationOf: () => undefined, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } })
    expect(closed).not.toHaveBeenCalled()
    entries = rows('.fixturens', '.orv')
    for (const listener of [...listeners]) listener()
    await vi.advanceTimersByTimeAsync(0)
    warn.mockRestore()
    expect(closed).toHaveBeenCalledTimes(1)
  })
})
