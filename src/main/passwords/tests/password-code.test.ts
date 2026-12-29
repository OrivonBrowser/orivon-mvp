import { describe, expect, it, vi } from 'vitest'
import { PASSWORDS_CODE, VAULT_ACCOUNT_NAME } from '../../integrations/builtins/passwords.js'
import { createPasswordCode, PASSWORDS_PRINCIPAL } from '../password-code.js'
import { SITE, vaultCodeRig } from './vault-code-rig.js'

type Door = Parameters<typeof createPasswordCode>[0] extends () => infer D ? D : never
const doorOf = (answer: () => unknown): { door: Door, callInternal: ReturnType<typeof vi.fn> } => {
  const callInternal = vi.fn(async () => await Promise.resolve(answer()))
  return { door: { callInternal } as unknown as Door, callInternal }
}

describe('the typed door to PASSWORD_0_1', () => {
  it('calls as the password principal, on behalf of the site a list or a reveal is for', async () => {
    const { door, callInternal } = doorOf(() => [])
    const code = createPasswordCode(() => door)
    await code.listForSite(SITE)
    await code.reveal('entry account', SITE, 'id-1')
    await code.save('entry account', SITE, 'ada', 'pw')
    await code.remove('entry account', 'id-1')
    expect(callInternal.mock.calls).toEqual([
      [PASSWORDS_PRINCIPAL, PASSWORDS_CODE, 'listForSite', [SITE], { onBehalfOf: SITE }],
      [PASSWORDS_PRINCIPAL, PASSWORDS_CODE, 'reveal', ['entry account', SITE, 'id-1'], { onBehalfOf: SITE }],
      [PASSWORDS_PRINCIPAL, PASSWORDS_CODE, 'save', ['entry account', SITE, 'ada', 'pw'], { onBehalfOf: SITE }],
      [PASSWORDS_PRINCIPAL, PASSWORDS_CODE, 'remove', ['entry account', 'id-1'], {}]
    ])
  })

  it('answers as nothing was found when a call fails, and logs the code of the failure and never a value', async () => {
    const log = vi.fn()
    const { door } = doorOf(() => { throw Object.assign(new Error('boom pw-secret'), { code: 'denied' }) })
    const code = createPasswordCode(() => door, log)
    expect(await code.listForSite(SITE)).toEqual([])
    expect(await code.reveal('a', SITE, 'id')).toBeNull()
    expect(await code.save('a', SITE, 'ada', 'pw-secret')).toBeNull()
    expect(await code.remove('a', 'id')).toBe(false)
    expect(log).toHaveBeenCalledTimes(4)
    expect(log).toHaveBeenCalledWith('[passwords] PASSWORD_0_1 reveal failed: denied')
    expect(log.mock.calls.flat().join('\n')).not.toMatch(/pw-secret|ada|site\.example/)
  })

  it('calls an error without a code unexpected', async () => {
    const log = vi.fn()
    const { door } = doorOf(() => { throw new Error('boom') })
    await createPasswordCode(() => door, log).listForSite(SITE)
    expect(log).toHaveBeenCalledWith('[passwords] PASSWORD_0_1 listForSite failed: unexpected')
  })

  it('reads the standards at each call: before they have started a call fails closed, after it works', async () => {
    const log = vi.fn()
    const { door } = doorOf(() => [])
    let started: Door | undefined
    const code = createPasswordCode(() => started, log)
    expect(await code.reveal('a', SITE, 'id')).toBeNull()
    expect(log).toHaveBeenCalledWith('[passwords] PASSWORD_0_1 reveal failed: unexpected')
    started = door
    expect(await code.listForSite(SITE)).toEqual([])
  })

  it('over the real standards, lists, reveals, keeps and forgets a login of the built-in vault, and reveals nothing for another site', async () => {
    const { code, vault } = vaultCodeRig()
    expect(await code.listForSite(SITE)).toEqual([])
    await vault.save({ origin: SITE, username: 'ada', password: 'pw' })
    const login = (await code.listForSite(SITE))[0]
    expect(login).toMatchObject({ username: 'ada', account: VAULT_ACCOUNT_NAME })
    const accountId = login?.accountId ?? ''
    expect(await code.reveal(accountId, SITE, login?.id ?? '')).toEqual({ username: 'ada', password: 'pw' })
    expect(await code.reveal(accountId, 'https://other.example', login?.id ?? '')).toBeNull()
    const kept = await code.save(accountId, SITE, 'grace', 'pw-2')
    expect(vault.list(SITE).map((entry) => entry.username).sort()).toEqual(['ada', 'grace'])
    expect(await code.remove(accountId, kept ?? '')).toBe(true)
    expect(vault.list(SITE).map((entry) => entry.username)).toEqual(['ada'])
  })
})
