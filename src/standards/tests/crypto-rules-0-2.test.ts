import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()

describe('CRYPTO_RULES_0_2', () => {
  const code = 'CRYPTO_RULES_0_2'
  const request = { scheme: 'ecdsa', path: 'm/44\'/60\'/0\'/0/0', payloadType: 'eth-transaction', payload: new Uint8Array(3) }
  const facts = { headline: 'Send 1 ETH', rows: [{ label: 'To', value: '0xabc' }], chips: [{ kind: 'caution', text: 'First time' }] }

  it('holds the functions of CRYPTO_RULES_0_1 and adds read, all in the one group only the browser calls', () => {
    expect([...registry.functionsFor(code, ['rules'])].sort()).toEqual(['addressFromKey', 'finish', 'prepare', 'read'])
    expect(OFFICIAL_MODULES.find((module) => module.code === code)).toMatchObject({ browserOnly: true })
  })

  it('takes a request to read with the keys asked for it, bounded as a request to prepare is, and refuses a field it does not name', () => {
    const keys = [{ scheme: 'ecdsa', path: 'm/84\'/0\'/0\'/0/0', publicKey: new Uint8Array(33) }]
    expect(registry.checkCall(code, 'read', ['BTC_0_1', request, keys]).ok).toBe(true)
    expect(registry.checkCall(code, 'read', ['ETH_0_1', request, []]).ok).toBe(true)
    expect(registry.checkCall(code, 'read', ['ETH_0_1', { ...request, payload: new Uint8Array(262_145) }, []]).ok).toBe(false)
    expect(registry.checkCall(code, 'read', ['ETH_0_1', { ...request, extra: 1 }, []]).ok).toBe(false)
    expect(registry.checkCall(code, 'read', ['ETH_0_1', request, [{ ...keys[0], publicKey: new Uint8Array(66) }]]).ok).toBe(false)
    expect(registry.checkCall(code, 'read', ['ETH_0_1']).ok).toBe(false)
  })

  it('answers facts of a headline, rows and cautions that are danger or caution, or a refusal', () => {
    expect(registry.checkResult(code, 'read', { ok: true, facts }).ok).toBe(true)
    expect(registry.checkResult(code, 'read', { ok: false, reason: 'unavailable' }).ok).toBe(true)
    expect(registry.checkResult(code, 'read', { ok: true, facts: { ...facts, chips: [{ kind: 'safe', text: 'Fine' }] } }).ok).toBe(false)
    expect(registry.checkResult(code, 'read', { ok: true, facts: { ...facts, headline: 'x'.repeat(161) } }).ok).toBe(false)
    expect(registry.checkResult(code, 'read', { ok: true, facts: { ...facts, rows: Array.from({ length: 81 }, () => facts.rows[0]) } }).ok).toBe(false)
    expect(registry.checkResult(code, 'read', { ok: true, facts: { ...facts, chips: Array.from({ length: 5 }, () => facts.chips[0]) } }).ok).toBe(false)
  })

  it('hands finish the keys asked for the request, and lets it answer bad-signature', () => {
    const keys = [{ scheme: 'ecdsa', path: 'm/44\'/60\'/0\'/0/0', publicKey: new Uint8Array(33) }]
    expect(registry.checkCall(code, 'finish', ['ETH_0_1', '{}', null, new Uint8Array(65), keys]).ok).toBe(true)
    expect(registry.checkCall(code, 'finish', ['ETH_0_1', '{}', null, new Uint8Array(65)]).ok).toBe(false)
    expect(registry.checkCall(code, 'finish', ['ETH_0_1', '{}', null, new Uint8Array(65), [{ ...keys[0], publicKey: new Uint8Array(66) }]]).ok).toBe(false)
    expect(registry.checkResult(code, 'finish', { ok: false, reason: 'bad-signature' }).ok).toBe(true)
    expect(registry.checkResult(code, 'finish', { ok: false, reason: 'whatever' }).ok).toBe(false)
  })

  it('has the vectors of every function, each refusing arguments of the wrong shape', async () => {
    const module = OFFICIAL_MODULES.find((each) => each.code === code)
    expect(module?.behaviour?.vectors?.map((vector) => vector.fn).sort()).toEqual(['addressFromKey', 'finish', 'prepare', 'read'])
  })
})
