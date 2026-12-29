import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import type { IntegrationsDomainDeps } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import { createPaymentRulesSettings } from '../../payments/payment-rules-settings.js'
import { createPaymentRulesStore, paymentRulesPath } from '../../payments/payment-rules-store.js'
import { profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const quiet = (): void => {}
const never = { kind: 'never-custodial' }

function domainOver (service: ReturnType<typeof createIntegrationsService>, extra: Partial<IntegrationsDomainDeps> = {}) {
  const remove: IntegrationsDomainDeps['remove'] = async () => ({ ok: false, reason: 'unknown' })
  const domain = integrationsDomain({ service, modules: [], remove, ...extra })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
}

describe('the rules file that a version does not read, set aside', () => {
  const NEWER = '{"version":2,"rules":{"ethereum":[{"kind":"never-custodial"}]}}'

  function blockedRules (answer: { clicked: boolean, response?: number }, privateSession = false) {
    const userData = profile()
    mkdirSync(join(userData, 'payments'), { recursive: true })
    writeFileSync(paymentRulesPath(userData), NEWER)
    const service = createIntegrationsService({ userData, privateSession, log: quiet })
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: quiet })
    const asked: unknown[] = []
    const ask = domainOver(service, {
      paymentRules: createPaymentRulesSettings({ store, facilitatorIds: () => [], shielding: () => [] }),
      ask: async (_caller, spec) => { asked.push(spec); return { response: answer.response ?? 0, clicked: answer.clicked } as never }
    })
    return { ask, asked, path: paymentRulesPath(userData) }
  }

  it('lists no opaque rule, and says which types hold rules it cannot read and whether the whole file is in doubt, only when one does', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'payments'), { recursive: true })
    writeFileSync(paymentRulesPath(userData), '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"},{"kind":"later"}],"lightning":"x"}}')
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: quiet })
    const ask = domainOver(service, { paymentRules: createPaymentRulesSettings({ store, facilitatorIds: () => [], shielding: () => [] }) })
    expect(await ask({ type: 'paymentRules' })).toEqual({
      ok: true,
      rules: { ethereum: [never], 'bitcoin-onchain': [], lightning: [] },
      shielding: [],
      unread: { whole: false, canSetAside: false, copied: false, aside: [], kept: { ethereum: 1, 'bitcoin-onchain': 0, lightning: 1 } }
    })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'unread', rule: { kind: 'unread' } })).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it('says the file is in doubt and may be set aside, and lists the copy that was kept', async () => {
    const { ask } = blockedRules({ clicked: true, response: 1 })
    expect(await ask({ type: 'paymentRules' })).toMatchObject({ ok: true, unread: { whole: true, canSetAside: true, aside: ['rules.json.corrupt'] } })
  })

  it('moves the file aside only after a question with two presses is answered with the button, and the rules then start empty', async () => {
    const { ask, asked, path } = blockedRules({ clicked: true, response: 1 })
    expect(await ask({ type: 'setAsidePaymentRules' })).toEqual({ ok: true })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ kind: 'confirm', warning: true, guarded: [1], doublePress: [1], cancelId: 0 })
    expect(() => readFileSync(path, 'utf8')).toThrow()
    expect(await ask({ type: 'paymentRules' })).toMatchObject({ ok: true, rules: { ethereum: [], 'bitcoin-onchain': [], lightning: [] }, unread: { whole: false, canSetAside: false } })
  })

  it('says declined, and moves nothing, when the question is cancelled, closed or answered by a script', async () => {
    for (const answer of [{ clicked: true, response: 0 }, { clicked: false, response: 1 }, { clicked: false, response: 0 }]) {
      const { ask, path } = blockedRules(answer)
      expect(await ask({ type: 'setAsidePaymentRules' })).toEqual({ ok: false, reason: 'declined' })
      expect(readFileSync(path, 'utf8')).toBe(NEWER)
    }
  })

  it('is refused in a private window, and asks nothing', async () => {
    const { ask, asked, path } = blockedRules({ clicked: true, response: 1 }, true)
    expect(await ask({ type: 'setAsidePaymentRules' })).toEqual({ ok: false, reason: 'private-session' })
    expect(asked).toEqual([])
    expect(readFileSync(path, 'utf8')).toBe(NEWER)
  })

  it('is unavailable, and asks nothing, when the file is not blocked or the build cannot ask', async () => {
    const userData = profile()
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    const asked: unknown[] = []
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: quiet })
    const fine = domainOver(service, {
      paymentRules: createPaymentRulesSettings({ store, facilitatorIds: () => [], shielding: () => [] }),
      ask: async (_caller, spec) => { asked.push(spec); return { response: 1, clicked: true } as never }
    })
    expect(await fine({ type: 'setAsidePaymentRules' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(asked).toEqual([])
    expect(await domainOver(service)({ type: 'setAsidePaymentRules' })).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('does not set a rule while the file is blocked: the change is not saved', async () => {
    const { ask, path } = blockedRules({ clicked: true, response: 1 })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'ethereum', kind: 'never-custodial', rule: never })).toEqual({ ok: false, reason: 'not-saved' })
    expect(readFileSync(path, 'utf8')).toBe(NEWER)
  })
})

describe('a rule this version cannot read, when the person sets another', () => {
  /** A file whose ethereum member holds no list, so it may hold a never-custodial rule this version cannot read; and a second rule of a kind in lightning. */
  const TEXT = '{"version":1,"rules":{"ethereum":{"never-custodial":true},"lightning":[{"kind":"max-fee","limit":"4.50","unit":"USD"},{"kind":"max-fee","limit":"9","unit":"USD"}]}}'

  function keptRules (answer: { clicked: boolean, response?: number }, privateSession = false) {
    const userData = profile()
    mkdirSync(join(userData, 'payments'), { recursive: true })
    writeFileSync(paymentRulesPath(userData), TEXT)
    const service = createIntegrationsService({ userData, privateSession, log: quiet })
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: quiet })
    const asked: Array<Record<string, unknown>> = []
    const ask = domainOver(service, {
      paymentRules: createPaymentRulesSettings({ store, facilitatorIds: () => [], shielding: () => [] }),
      ask: async (_caller, spec) => { asked.push(spec as unknown as Record<string, unknown>); return { response: answer.response ?? 0, clicked: answer.clicked } as never }
    })
    return { ask, asked, path: paymentRulesPath(userData) }
  }
  const prefer = { type: 'setPaymentRule', paymentType: 'ethereum', kind: 'prefer-lightning', rule: { kind: 'prefer-lightning' } }

  it('asks first, and Keep leaves the bytes of the type as they were', async () => {
    const { ask, asked, path } = keptRules({ clicked: true, response: 0 })
    expect(await ask(prefer)).toEqual({ ok: false, reason: 'declined' })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ kind: 'confirm', warning: true, buttons: ['Keep', expect.stringContaining('Replace')], cancelId: 0, guarded: [1], doublePress: [1] })
    expect(String(asked[0]?.message)).toContain('Ethereum payments')
    expect(String(asked[0]?.message)).toContain('Prefer Lightning')
    expect(readFileSync(path, 'utf8')).toBe(TEXT)
  })

  it.each([{ clicked: false, response: 1 }, { clicked: false, response: 0 }])('leaves the file alone when the question is closed or answered by a script', async (answer) => {
    const { ask, path } = keptRules(answer)
    expect(await ask(prefer)).toEqual({ ok: false, reason: 'declined' })
    expect(readFileSync(path, 'utf8')).toBe(TEXT)
  })

  it('replaces only when the person presses Replace, and then the rule is the type\'s', async () => {
    const { ask, asked, path } = keptRules({ clicked: true, response: 1 })
    expect(await ask(prefer)).toEqual({ ok: true })
    expect(asked).toHaveLength(1)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ rules: { ethereum: [{ kind: 'prefer-lightning' }] } })
  })

  it('asks for a clear that takes a second rule of the kind with it, and names it in words', async () => {
    const { ask, asked, path } = keptRules({ clicked: true, response: 0 })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'lightning', kind: 'max-fee', rule: null })).toEqual({ ok: false, reason: 'declined' })
    expect(String(asked[0]?.message)).toContain('a rule of that kind')
    expect(readFileSync(path, 'utf8')).toBe(TEXT)
  })

  it('asks nothing for a choice that replaces nothing it cannot read', async () => {
    const { ask, asked } = keptRules({ clicked: true, response: 1 })
    expect(await ask({ type: 'setPaymentRule', paymentType: 'bitcoin-onchain', kind: 'never-custodial', rule: never })).toEqual({ ok: true })
    expect(asked).toEqual([])
  })

  it('asks nothing and changes nothing in a private window', async () => {
    const { ask, asked, path } = keptRules({ clicked: true, response: 1 }, true)
    expect(await ask(prefer)).toEqual({ ok: false, reason: 'private-session' })
    expect(asked).toEqual([])
    expect(readFileSync(path, 'utf8')).toBe(TEXT)
  })

  it('is unavailable, and changes nothing, when the build cannot ask', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'payments'), { recursive: true })
    writeFileSync(paymentRulesPath(userData), TEXT)
    const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: quiet })
    const ask = domainOver(service, { paymentRules: createPaymentRulesSettings({ store, facilitatorIds: () => [], shielding: () => [] }) })
    expect(await ask(prefer)).toEqual({ ok: false, reason: 'unavailable' })
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toBe(TEXT)
  })
})
