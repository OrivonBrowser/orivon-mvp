import { describe, expect, it } from 'vitest'
import { atLeast, judgeLogin, readVersion } from '../login.js'
import type { CheckCode } from '../login.js'

const subscription = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'person@example.test', orgId: 'org-1', orgName: 'Person', subscriptionType: 'max' }

const refusal = (code: CheckCode): unknown => ({ ok: false, code })

describe('judgeLogin, on what `claude auth status --json` printed for each way of being signed in', () => {
  it('accepts the plan login of a Pro, Max or Ultra plan, however the type is written', () => {
    expect(judgeLogin(subscription)).toEqual({ ok: true, plan: 'max' })
    for (const [written, plan] of [['pro', 'pro'], ['Pro', 'pro'], ['claude_pro', 'pro'], ['max_20x', 'max'], ['ultra', 'ultra']] as const) {
      expect(judgeLogin({ ...subscription, subscriptionType: written })).toEqual({ ok: true, plan })
    }
  })

  it('refuses a computer that is not signed in', () => {
    expect(judgeLogin({ loggedIn: false, authMethod: 'none' })).toEqual(refusal('not-signed-in'))
    expect(judgeLogin({ ...subscription, loggedIn: false })).toEqual(refusal('not-signed-in'))
  })

  it('refuses every login that is a key, and a plan login with a key behind it', () => {
    expect(judgeLogin({ loggedIn: true, authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY', apiProvider: 'firstParty' })).toEqual(refusal('api-key-login'))
    expect(judgeLogin({ loggedIn: true, authMethod: 'api_key_helper', apiProvider: 'firstParty' })).toEqual(refusal('api-key-login'))
    expect(judgeLogin({ ...subscription, apiKeySource: 'ANTHROPIC_API_KEY' })).toEqual(refusal('api-key-login'))
    expect(judgeLogin({ ...subscription, apiKeySource: 'none' })).toEqual({ ok: true, plan: 'max' })
  })

  it('refuses a token and a cloud provider, which are logins that no plan pays for', () => {
    expect(judgeLogin({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' })).toEqual(refusal('other-login'))
    expect(judgeLogin({ loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' })).toEqual(refusal('other-login'))
    expect(judgeLogin({ ...subscription, apiProvider: 'bedrock' })).toEqual(refusal('not-first-party'))
  })

  it('refuses Team and Enterprise accounts, and a plan it cannot name', () => {
    for (const written of ['team', 'Team_Premium', 'enterprise', 'claude_enterprise', 'edu']) expect(judgeLogin({ ...subscription, subscriptionType: written })).toEqual(refusal('organisation-plan'))
    for (const written of ['free', '', undefined, 7, 'maximum']) expect(judgeLogin({ ...subscription, subscriptionType: written })).toEqual(refusal('unknown-plan'))
  })

  it('refuses an answer that is not an object with an authMethod', () => {
    for (const answer of [null, 'text', 3, [], {}, { loggedIn: true }]) expect(judgeLogin(answer)).toEqual(refusal('login-unreadable'))
  })
})

describe('the version', () => {
  it('is read only from the line this program prints, and held to the floor part by part', () => {
    expect(readVersion('2.1.355 (Claude Code)\n')).toBe('2.1.355')
    for (const bad of ['', '2.1.355', '2.1 (Claude Code)', 'v2.1.355 (Claude Code)', '2.1.355 (Claude Code) and more']) expect(readVersion(bad)).toBe('')
    for (const [version, ok] of [['2.1.296', true], ['2.1.295', false], ['2.0.999', false], ['2.2.0', true], ['3.0.0', true], ['10.0.0', true]] as const) expect(atLeast(version), version).toBe(ok)
  })
})
