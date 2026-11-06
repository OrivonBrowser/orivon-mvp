// WEB_FETCH_0_1: the bounds its schema states are the bounds the browser enforces, the refusals it lists are what an address must pass,
// and the code is one only the browser answers.
import { describe, expect, it } from 'vitest'
import { MAX_PAGE_BYTES, MAX_PAGE_TEXT, MAX_REDIRECTS, MAX_URL_LENGTH } from '../../main/standards/web-fetch/limits.js'
import { checkArgs, checkResult } from '../call-shape.js'
import { effectiveRisk } from '../floors.js'
import type { StandardModule } from '../module-format.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'
import { validateModule } from '../validate-module.js'

const module = OFFICIAL_MODULES.find((candidate) => candidate.code === 'WEB_FETCH_0_1') as StandardModule
const fetchText = module.functions.fetchText!

const page = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ url: 'https://pages.example/', status: 200, contentType: 'text/html', text: 'hello', truncated: false, trust: 'untrusted', ...extra })

describe('WEB_FETCH_0_1 as a module', () => {
  it('validates, and is one core code with one group, read, at risk 5', () => {
    const result = validateModule(module)
    expect(result.ok ? [] : result.errors).toEqual([])
    expect(module.kind).toBe('core')
    expect(Object.keys(module.groups)).toEqual(['read'])
    expect(module.groups.read).toMatchObject({ words: 'Read web pages as text', risk: 5 })
    expect(effectiveRisk(module.groups.read!.risk, module.groups.read!.section)).toBe(5)
    expect(Object.keys(module.functions)).toEqual(['fetchText'])
    expect(fetchText.effect).toBe('network')
  })

  it('is answered by the browser alone, so no integration provides it', () => {
    const registry = createOfficialRegistry()
    expect(registry.isCoreAnswered('WEB_FETCH_0_1')).toBe(true)
    expect(registry.functionsFor('WEB_FETCH_0_1')).toEqual(['fetchText'])
  })

  it('takes one address up to the length the browser reads, and no more', () => {
    const address = (length: number): string => `https://pages.example/${'a'.repeat(length - 'https://pages.example/'.length)}`
    expect(checkArgs(fetchText, [address(MAX_URL_LENGTH)]).ok).toBe(true)
    expect(checkArgs(fetchText, [address(MAX_URL_LENGTH + 1)]).ok).toBe(false)
    expect(checkArgs(fetchText, []).ok).toBe(false)
    expect(checkArgs(fetchText, ['https://pages.example/', {}]).ok).toBe(false)
    expect(checkArgs(fetchText, [5]).ok).toBe(false)
  })

  it('answers the address, status, type and text, with the text up to the bound the browser cuts it at', () => {
    expect(checkResult(fetchText, page()).ok).toBe(true)
    expect(checkResult(fetchText, page({ text: 'a'.repeat(MAX_PAGE_TEXT) })).ok).toBe(true)
    expect(checkResult(fetchText, page({ text: 'a'.repeat(MAX_PAGE_TEXT + 1) })).ok).toBe(false)
    expect(checkResult(fetchText, page({ status: 99 })).ok).toBe(false)
    expect(checkResult(fetchText, page({ status: 600 })).ok).toBe(false)
    expect(checkResult(fetchText, page({ truncated: undefined })).ok).toBe(false)
  })

  it('says every answer is untrusted, and no other value is an answer', () => {
    expect(checkResult(fetchText, page({ trust: 'trusted' })).ok).toBe(false)
    const { trust: _trust, ...without } = page()
    expect(checkResult(fetchText, without).ok).toBe(false)
  })

  it('states the bounds it holds in its behaviour text', () => {
    const text = module.behaviour?.text ?? ''
    expect(text).toContain(`${String(MAX_PAGE_BYTES / (1024 * 1024))} MiB`)
    expect(text).toContain(MAX_PAGE_TEXT.toLocaleString('en-US'))
    expect(text).toContain(`At most ${String(MAX_REDIRECTS)} redirects`)
    expect(text).toMatch(/untrusted/)
  })

  it('lists the refusals: an address that is not https, carries a credential, or names this computer or a local network', () => {
    const refused = (module.behaviour?.vectors ?? []).filter((vector) => vector.expect.kind === 'error')
    const addresses = refused.map((vector) => String(vector.args[0]))
    expect(refused.every((vector) => vector.expect.kind === 'error' && vector.expect.code === 'invalid')).toBe(true)
    for (const wanted of [/^http:/, /^ftp:/, /@/, /127\.0\.0\.1/, /localhost/, /\[::1\]/, /\[::ffff:/, /192\.168\./, /169\.254\.169\.254/, /^https:\/\/\d+\/$/, /^not an address$/]) expect(addresses.some((address) => wanted.test(address)), String(wanted)).toBe(true)
  })

  it('says nothing of a vendor, and the one vector that reaches the network is marked live', () => {
    expect(JSON.stringify(module)).not.toMatch(/openai|anthropic|claude|gpt|gemini|google|chrome/i)
    const live = (module.behaviour?.vectors ?? []).filter((vector) => vector.live === true)
    expect(live).toHaveLength(1)
  })
})
