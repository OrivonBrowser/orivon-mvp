import { describe, expect, it } from 'vitest'
import { LOGIN_WORDS, checkLogin, judgeLogin } from '../login-check.js'
import type { LoginRefusalCode } from '../login-check.js'
import type { Program } from '../program-finder.js'
import type { RunProgram } from '../run-program.js'

const subscription = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'person@example.test', orgId: 'org-1', orgName: 'Person', subscriptionType: 'max' }

const refusal = (code: LoginRefusalCode): unknown => ({ ok: false, code, words: LOGIN_WORDS[code] })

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

const program: Program = { path: '/versions/claude', leadingArgs: ['fixture.mjs'], pathKind: 'home-install', format: 'elf', version: '2.1.296' }

const answering = (stdout: string, timedOut = false): RunProgram & { seen: unknown[] } => {
  const seen: unknown[] = []
  return Object.assign((async (file, args, options) => { seen.push({ file, args, env: options.env, cwd: options.cwd }); return { ok: !timedOut, code: 0, stdout, timedOut } }) as RunProgram, { seen })
}

describe('checkLogin', () => {
  it('asks the program with the allowed environment in an empty folder, and passes the plan login', async () => {
    const run = answering(JSON.stringify(subscription))
    const env = { HOME: '/home/p', PATH: '/bin', ANTHROPIC_API_KEY: 'sk-ant', CLAUDE_CODE_OAUTH_TOKEN: 'tok' }
    expect(await checkLogin(program, { platform: 'linux', env, run, cwd: '/work' })).toEqual({ ok: true, plan: 'max' })
    expect(run.seen).toEqual([{ file: '/versions/claude', args: ['fixture.mjs', 'auth', 'status', '--json'], env: { HOME: '/home/p', PATH: '/bin' }, cwd: '/work' }])
  })

  it('reads the answer of a program that exits with an error when it is not signed in', async () => {
    const run: RunProgram = async () => ({ ok: false, code: 1, stdout: JSON.stringify({ loggedIn: false, authMethod: 'none' }), timedOut: false })
    expect(await checkLogin(program, { platform: 'linux', env: {}, run, cwd: '/work' })).toEqual(refusal('not-signed-in'))
  })

  it('refuses when the program does not answer, answers late or answers noise', async () => {
    expect(await checkLogin(program, { platform: 'linux', env: {}, run: answering('', true), cwd: '/work' })).toEqual(refusal('login-unreadable'))
    expect(await checkLogin(program, { platform: 'linux', env: {}, run: answering('Not JSON'), cwd: '/work' })).toEqual(refusal('login-unreadable'))
  })

  it('says nothing of the account in the words it gives', async () => {
    const result = await checkLogin(program, { platform: 'linux', env: {}, run: answering(JSON.stringify({ ...subscription, subscriptionType: 'team' })), cwd: '/work' })
    expect(JSON.stringify(result)).not.toMatch(/person@example|org-1|Person/)
    expect(Object.values(LOGIN_WORDS).join(' ')).not.toMatch(/@/)
  })
})
