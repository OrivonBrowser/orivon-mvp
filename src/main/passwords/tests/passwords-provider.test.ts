import { describe, expect, it, vi } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { CallScope } from '../../../wallet/account.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { PASSWORDS_CODE, VAULT_ACCOUNT_NAME, VAULT_ENTRY_ID } from '../../integrations/builtins/passwords.js'
import { PASSWORDS_PRINCIPAL } from '../password-code.js'
import { accountHandle, LIST_WAIT_MS } from '../passwords-provider.js'
import type { VaultAccountRef } from '../passwords-provider.js'
import { VAULT_ACCOUNT_ID, VAULT_SCHEME } from '../vault-account.js'
import { memoryVault } from '../vault.js'
import { builtInRef, OTHER, SITE, vaultCodeRig } from './vault-code-rig.js'

const BUILT_IN = accountHandle({ entryId: VAULT_ENTRY_ID, accountId: VAULT_ACCOUNT_ID })
const call = (principal: string, fn: string, args: readonly unknown[], rig = vaultCodeRig()) => rig.callAs(principal, fn, args)

/** A second vault Account: a third party's, answering from a list of its own. */
function thirdParty (answer: (operation: Record<string, unknown>) => unknown, id = 'vault-b'): VaultAccountRef & { readonly asked: Array<Record<string, unknown>> } {
  const asked: Array<Record<string, unknown>> = []
  return {
    entryId: 'https://pm.example#vault', accountId: id, name: 'Password manager', scheme: 'pm-vault', asked,
    provider: {
      accountOperate: async (_id, request) => {
        const operation = JSON.parse(new TextDecoder().decode(request.payload)) as Record<string, unknown>
        asked.push(operation)
        return { ok: true, signature: new TextEncoder().encode(JSON.stringify(answer(operation))) }
      }
    }
  }
}

describe('only the browser\'s own password code may call PASSWORD_0_1', () => {
  it('refuses every other internal caller, whatever it asks (test first)', async () => {
    const rig = vaultCodeRig()
    const login = await rig.vault.save({ origin: SITE, username: 'ada', password: 'secret-pw' })
    const reveal = [BUILT_IN, SITE, login?.id ?? '']
    for (const principal of ['internal:browser', 'internal:verifier']) {
      await expect(call(principal, 'reveal', reveal, rig), principal).rejects.toMatchObject({ code: 'denied' })
      await expect(call(principal, 'listForSite', [SITE], rig), principal).rejects.toMatchObject({ code: 'denied' })
      await expect(call(principal, 'save', [BUILT_IN, SITE, 'eve', 'pw'], rig), principal).rejects.toMatchObject({ code: 'denied' })
      await expect(call(principal, 'remove', [BUILT_IN, login?.id ?? ''], rig), principal).rejects.toMatchObject({ code: 'denied' })
    }
    expect(rig.vault.list()).toHaveLength(1)
    expect(rig.vault.list(SITE)[0]?.used).toBe(0)
  })

  it('refuses a principal that is not on the internal list, with the same denial', async () => {
    const rig = vaultCodeRig()
    for (const principal of [SITE, 'integration:https://pm.example#vault', 'internal:wallet', 'internal:passwords ']) {
      await expect(call(principal, 'listForSite', [SITE], rig), principal).rejects.toMatchObject({ code: 'denied' })
    }
  })

  it('answers its own caller', async () => {
    const rig = vaultCodeRig()
    await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw' })
    expect(await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig)).toEqual([expect.objectContaining({ accountId: BUILT_IN, account: VAULT_ACCOUNT_NAME, username: 'ada' })])
  })

  it('serves the call to no one on a chain it did not start: a nested call as another caller is refused', async () => {
    const rig = vaultCodeRig()
    const seen: unknown[] = []
    rig.standards.providers.add({
      id: 'relay', name: 'Relay', where: 'this computer', codes: ['IPFS_0_1'],
      call: async (_code, _fn, _args, context) => {
        seen.push(await rig.standards.router.callInternal('internal:browser', PASSWORDS_CODE, 'listForSite', [SITE], { parent: context }).catch((error: unknown) => (error as { code: string }).code))
        return new Uint8Array(0)
      }
    })
    await rig.standards.router.callInternal('internal:browser', 'IPFS_0_1', 'get', ['bafy'], {}).catch(() => undefined)
    expect(seen).toEqual(['denied'])
  })
})

describe('a question put to a vault Account ends with the call that asked it', () => {
  /** A vault Account that never answers, and remembers the scope of each question it was asked. */
  function silentVault (): VaultAccountRef & { readonly scopes: Array<CallScope | undefined> } {
    const scopes: Array<CallScope | undefined> = []
    return { ...thirdParty(() => []), scopes, provider: { accountOperate: async (_id, _request, scope) => { scopes.push(scope); return await new Promise(() => {}) } } }
  }
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 0) }) }

  it('is ended when the call is, so a page that left holds no place among the calls in flight', async () => {
    const rig = vaultCodeRig()
    const vault = silentVault()
    rig.refs.push(vault)
    const left = new AbortController()
    const pending = rig.standards.router.callInternal(PASSWORDS_PRINCIPAL, PASSWORDS_CODE, 'reveal', [accountHandle(vault), SITE, 'b1'], { signal: left.signal }).catch((error: unknown) => (error as { code: string }).code)
    await settle()
    expect(vault.scopes).toHaveLength(1)
    expect(vault.scopes[0]?.signal?.aborted).toBe(false)
    left.abort()
    expect(await pending).toBe('closed')
    expect(vault.scopes[0]?.signal?.aborted).toBe(true)
  })

  it('is ended for a vault the listing gave up on after LIST_WAIT_MS', async () => {
    vi.useFakeTimers()
    try {
      const rig = vaultCodeRig()
      const vault = silentVault()
      rig.refs.push(vault)
      const pending = call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig)
      await vi.advanceTimersByTimeAsync(0)
      expect(vault.scopes).toHaveLength(1)
      expect(vault.scopes[0]?.signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(LIST_WAIT_MS + 1)
      await pending
      expect(vault.scopes[0]?.signal?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a page cannot tell that PASSWORD_0_1 exists', () => {
  it('is not offered to a page: no provider for it, a denied call, and a plan that reads like an unknown code', () => {
    const rig = vaultCodeRig()
    const router = rig.standards.router
    expect(router.forBroker.hasProvider(PASSWORDS_CODE, SITE)).toBe(false)
    expect(router.forBroker.hasProvider('XMR_0_1', SITE)).toBe(false)
    expect(router.hasProvider(PASSWORDS_CODE, SITE)).toBe(false)
    expect(router.hasProvider(PASSWORDS_CODE, 'internal:passwords')).toBe(true)
    const use = createUseCapability({ ledger: new CodeGrantLedger({ now: () => 1 }), standards: rig.standards.view, now: () => 1, canonical: (origin) => origin })
    const asked = use.plan(SITE, [PASSWORDS_CODE, 'XMR_0_1']).codes
    expect(asked[0]).toEqual({ ...asked[1], code: PASSWORDS_CODE })
    expect(asked[0]).toEqual({ code: PASSWORDS_CODE, known: false, groups: [], declined: false })
    expect(use.handleFor(SITE, PASSWORDS_CODE, { provided: true })).toBeNull()
    expect(() => use.authorize(SITE, PASSWORDS_CODE, 'reveal', [BUILT_IN, SITE, 'x'])).toThrow(expect.objectContaining({ code: 'denied' }))
    expect(() => use.authorize(SITE, 'XMR_0_1', 'reveal', [BUILT_IN, SITE, 'x'])).toThrow(expect.objectContaining({ code: 'denied' }))
  })

  it('stays out of a page\'s reach even when the page names the principal it would need', async () => {
    const rig = vaultCodeRig()
    await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw' })
    const forged = { ...topLevel('internal:passwords', Date.now(), 10_000), code: PASSWORDS_CODE, fn: 'listForSite', args: [SITE] }
    await expect(rig.standards.useRouter.call(forged, new AbortController().signal)).rejects.toMatchObject({ code: 'denied' })
    const site = { ...topLevel(SITE, Date.now(), 10_000), code: PASSWORDS_CODE, fn: 'listForSite', args: [SITE] }
    await expect(rig.standards.useRouter.call(site, new AbortController().signal)).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('listForSite', () => {
  it('lists the logins of every vault Account with the Account\'s name, built-in vault first', async () => {
    const rig = vaultCodeRig()
    await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw' })
    const other = thirdParty(() => [{ id: 'b1', username: 'grace', used: 9 }])
    rig.refs.push(other)
    const listed = await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig)
    expect(listed).toEqual([
      expect.objectContaining({ accountId: BUILT_IN, account: VAULT_ACCOUNT_NAME, username: 'ada' }),
      { accountId: accountHandle(other), account: 'Password manager', id: 'b1', username: 'grace', used: 9 }
    ])
    expect(other.asked).toEqual([{ op: 'list', origin: SITE }])
  })

  it('names two Accounts of different providers that share an id by both, so they are never confused', async () => {
    const rig = vaultCodeRig()
    const one = thirdParty(() => [{ id: 'same', username: 'a', used: 0 }], VAULT_ACCOUNT_ID)
    rig.refs.push(one)
    const listed = await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig) as Array<{ accountId: string }>
    expect(listed.map((entry) => entry.accountId)).toEqual([accountHandle(one)])
    expect(accountHandle(one)).not.toBe(BUILT_IN)
  })

  it('leaves out a vault that refuses, fails, or answers with anything but logins, and a password a vault tries to add', async () => {
    const rig = vaultCodeRig('private')
    rig.refs.push(
      thirdParty(() => 'hello', 'junk'),
      thirdParty(() => [{ id: 'b1', username: 'grace', used: 0, password: 'leak' }, { id: 'b2', username: 'ok', used: 1 }], 'extras'),
      { ...thirdParty(() => []), provider: { accountOperate: async () => { throw new Error('boom') } } }
    )
    const listed = await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig) as Array<{ username: string }>
    expect(listed.map((entry) => entry.username)).toEqual(['ok'])
    expect(JSON.stringify(listed)).not.toContain('leak')
  })

  it('waits for a slow vault no longer than LIST_WAIT_MS, and lists the others', async () => {
    vi.useFakeTimers()
    try {
      const rig = vaultCodeRig()
      await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw' })
      rig.refs.push({ ...thirdParty(() => []), provider: { accountOperate: async () => await new Promise(() => {}) } })
      const pending = call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig)
      await vi.advanceTimersByTimeAsync(LIST_WAIT_MS + 1)
      expect(await pending).toEqual([expect.objectContaining({ username: 'ada' })])
    } finally {
      vi.useRealTimers()
    }
  })

  it('lists the browser\'s own vault without waiting for the installed ones, which a silent list holds back for no longer than LIST_WAIT_MS', async () => {
    vi.useFakeTimers()
    try {
      const rig = vaultCodeRig('ready', () => {}, async () => await new Promise(() => {}))
      await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw' })
      let settled = false
      const pending = call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig).finally(() => { settled = true })
      await vi.advanceTimersByTimeAsync(LIST_WAIT_MS - 1)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(2)
      expect(await pending).toEqual([expect.objectContaining({ username: 'ada' })])
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the name of an Account as one line, bounded, and falls back to a plain name', async () => {
    const rig = vaultCodeRig('private')
    rig.refs.push(thirdParty(() => [{ id: 'a', username: 'x', used: 0 }], 'a'), thirdParty(() => [{ id: 'b', username: 'y', used: 0 }], 'b'))
    rig.refs[1] = { ...(rig.refs[1] as VaultAccountRef), name: `Real\u202Eevil\n${'x'.repeat(300)}` }
    rig.refs[2] = { ...(rig.refs[2] as VaultAccountRef), name: ' \u200B ' }
    const listed = await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig) as Array<{ account: string }>
    expect(listed[0]?.account).toMatch(/^Real\\u\{202e\}evil x+\.\.\.$/)
    expect(listed[0]?.account).not.toMatch(/[\u202E\n]/)
    expect(listed[0]?.account.length).toBe(120)
    expect(listed[1]?.account).toBe('\\u{200b}')
  })

  it('spells the Braille blank, the Hangul filler and a bidirectional mark in the name of an Account, and falls back for no name at all', async () => {
    const rig = vaultCodeRig('private')
    rig.refs.push(thirdParty(() => [{ id: 'a', username: 'x', used: 0 }], 'a'), thirdParty(() => [{ id: 'b', username: 'y', used: 0 }], 'b'))
    rig.refs[1] = { ...(rig.refs[1] as VaultAccountRef), name: 'Main\u2800account\u3164' }
    rig.refs[2] = { ...(rig.refs[2] as VaultAccountRef), name: 'Vault\u200e' }
    const listed = await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig) as Array<{ account: string }>
    expect(listed[0]?.account).toBe('Main\\u{2800}account\\u{3164}')
    expect(listed[1]?.account).toBe('Vault\\u{200e}')
    rig.refs[1] = { ...(rig.refs[1] as VaultAccountRef), name: '  ' }
    expect(((await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig)) as Array<{ account: string }>)[0]?.account).toBe('Saved passwords')
  })

  it('refuses an origin that is not a web origin', async () => {
    const rig = vaultCodeRig()
    for (const origin of ['file:///etc', 'https://site.example/path', 'site.example', '']) {
      await expect(call(PASSWORDS_PRINCIPAL, 'listForSite', [origin], rig), origin).rejects.toMatchObject({ code: 'invalid' })
    }
  })
})

describe('a call that names an Account goes to that Account alone', () => {
  it('denies a call naming a built-in vault that cannot answer, and never asks another Account or provider', async () => {
    for (const state of ['private', 'unavailable'] as const) {
      const rig = vaultCodeRig(state)
      const other = thirdParty(() => 'l-other')
      rig.refs.push(other)
      const stray = vi.fn(async () => 'stray')
      const strayProvider: CodeProvider = { id: 'stray', name: 'Stray', where: 'this computer', codes: [PASSWORDS_CODE], call: stray }
      rig.standards.providers.add(strayProvider)
      await expect(call(PASSWORDS_PRINCIPAL, 'save', [BUILT_IN, SITE, 'ada', 'typed-password'], rig), state).rejects.toMatchObject({ code: 'denied' })
      await expect(call(PASSWORDS_PRINCIPAL, 'reveal', [BUILT_IN, SITE, 'l1'], rig), state).rejects.toMatchObject({ code: 'denied' })
      await expect(call(PASSWORDS_PRINCIPAL, 'remove', [BUILT_IN, 'l1'], rig), state).rejects.toMatchObject({ code: 'denied' })
      expect(other.asked).toEqual([])
      expect(stray).not.toHaveBeenCalled()
      expect(rig.vault.list()).toEqual([])
    }
  })

  it('denies a call naming an Account nobody holds, and one whose reply is not an answer', async () => {
    const rig = vaultCodeRig()
    await expect(call(PASSWORDS_PRINCIPAL, 'save', ['builtin:nobody nothing', SITE, 'ada', 'pw'], rig)).rejects.toMatchObject({ code: 'denied' })
    await expect(call(PASSWORDS_PRINCIPAL, 'save', ['nothing-here', SITE, 'ada', 'pw'], rig)).rejects.toMatchObject({ code: 'denied' })
    rig.refs.push(thirdParty(() => ({ username: 'x' }), 'odd'))
    await expect(call(PASSWORDS_PRINCIPAL, 'reveal', [accountHandle(rig.refs[1] as VaultAccountRef), SITE, 'x'], rig)).rejects.toMatchObject({ code: 'denied' })
  })

  it('saves to the Account named, and a password typed for one vault is never offered to another', async () => {
    const rig = vaultCodeRig()
    const other = thirdParty(() => 'b-1')
    rig.refs.push(other)
    const saved = await call(PASSWORDS_PRINCIPAL, 'save', [BUILT_IN, SITE, 'ada', 'typed-password'], rig)
    expect(saved).toEqual(rig.vault.list(SITE)[0]?.id)
    expect(other.asked).toEqual([])
    expect(await call(PASSWORDS_PRINCIPAL, 'save', [accountHandle(other), SITE, 'grace', 'pw-b'], rig)).toBe('b-1')
    expect(other.asked).toEqual([{ op: 'save', origin: SITE, username: 'grace', password: 'pw-b' }])
    expect(rig.vault.list(SITE)).toHaveLength(1)
  })

  it('removes a login of the Account named and answers whether it was there', async () => {
    const rig = vaultCodeRig()
    const login = await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw' })
    expect(await call(PASSWORDS_PRINCIPAL, 'remove', [BUILT_IN, login?.id ?? ''], rig)).toBe(true)
    expect(await call(PASSWORDS_PRINCIPAL, 'remove', [BUILT_IN, login?.id ?? ''], rig)).toBe(false)
  })
})

describe('reveal stays bound to the origin the browser names', () => {
  it('answers the login under that origin, and null for another origin\'s login, whatever id is sent', async () => {
    const rig = vaultCodeRig()
    const here = await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw-here' })
    const there = await rig.vault.save({ origin: OTHER, username: 'eve', password: 'pw-there' })
    expect(await call(PASSWORDS_PRINCIPAL, 'reveal', [BUILT_IN, SITE, here?.id ?? ''], rig)).toEqual({ username: 'ada', password: 'pw-here' })
    expect(await call(PASSWORDS_PRINCIPAL, 'reveal', [BUILT_IN, SITE, there?.id ?? ''], rig)).toBeNull()
    expect(await call(PASSWORDS_PRINCIPAL, 'reveal', [BUILT_IN, OTHER, here?.id ?? ''], rig)).toBeNull()
    expect(await call(PASSWORDS_PRINCIPAL, 'reveal', [BUILT_IN, SITE, 'nope'], rig)).toBeNull()
  })

  it('asks only the Account it is told: another vault\'s login of that id is not reachable through the built-in one', async () => {
    const rig = vaultCodeRig()
    const other = thirdParty(() => ({ username: 'grace', password: 'pw-b' }))
    rig.refs.push(other)
    const own = await rig.vault.save({ origin: SITE, username: 'ada', password: 'pw-a' })
    expect(await call(PASSWORDS_PRINCIPAL, 'reveal', [BUILT_IN, SITE, own?.id ?? ''], rig)).toEqual({ username: 'ada', password: 'pw-a' })
    expect(other.asked).toEqual([])
    expect(await call(PASSWORDS_PRINCIPAL, 'reveal', [accountHandle(other), SITE, 'b1'], rig)).toEqual({ username: 'grace', password: 'pw-b' })
  })

  it('sends the built-in Account\'s scheme and a request that is not a coin\'s', async () => {
    const vault = memoryVault()
    const ref = builtInRef(vault)
    const operate = vi.spyOn(ref.provider, 'accountOperate')
    const rig = vaultCodeRig()
    rig.refs[0] = { ...ref, provider: { accountOperate: operate } }
    await call(PASSWORDS_PRINCIPAL, 'listForSite', [SITE], rig)
    expect(operate).toHaveBeenCalledWith(VAULT_ACCOUNT_ID, expect.objectContaining({ scheme: VAULT_SCHEME, payloadType: 'password-entry', path: '', context: {} }), { signal: expect.any(AbortSignal) })
  })
})
