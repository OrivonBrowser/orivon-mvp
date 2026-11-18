// The person's own Claude Code answers LLM_0_1 in the real shell. A fixture program stands in for it (test/integrations/claude-code-fixture.mjs: it
// speaks the stream-json the real one was recorded speaking and calls the loopback tool bridge the browser opens, as the real one does), found through the
// test build's seam; the real program is never started. The checks of the program and the login are the shipped ones: the fixture is a native program judged
// by its header bytes, and `auth status --json` is read from it before each session.
//
// What it proves: an API-key login is refused at the connect and at the start of a session; an integration reads a streamed answer with its usage; a tool
// call the program makes comes out as a `toolCall` item that ends the turn, and the next `respond` of the same conversation carries the result into the
// same process; the integration leaving its stream ends the process and the program it started; a spent plan answers `usage-limit` and the call walks on, and
// the plan rests, starting no program, until the time the Models page names or the person asks again;
// a picture in a message, or in a tool's result, reaches the program as a picture; a thinking block the program prints with no word of it is one reasoning item with no text;
// the report's reading and the profile hold no path, token or content; a message that begins with a slash reaches the program as words, never as one
// of its commands, and a program that lists commands is refused and counted; disconnecting ends every session and removes the row and the provider.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-claude-code-provider.test.ts
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { LedgerEntry } from '../../src/main/standards/model-providers/call-ledger.js'
import type { CheckSummary, ClaudeCodeStatus, ClaudeCodeView, ConnectResult } from '../../src/main/standards/claude-code/claude-code-service.js'
import { CLAUDE_CODE_ID, CLAUDE_API_ORIGIN, CLAUDE_MODELS } from '../../src/main/standards/claude-code/limits.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { API_KEY_LOGIN, MAX_PLAN, alive, claudeHook, fixtureFiles, gone, pidOf } from './claude-code-support.js'
import type { FixtureFiles } from './claude-code-support.js'
import { hook as modelsHook } from './model-provider-support.js'
import { launchModels, modelWhen } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { seam } from './install-seam-support.js'

const ROW_ID = `builtin:${CLAUDE_CODE_ID}`
let dir: string
let fixture: FixtureFiles
let run: ModelRun
let asker: Awaited<ReturnType<ModelRun['consumer']>>

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-claude-code-e2e-'))
  fixture = fixtureFiles(dir)
  run = await launchModels({ env: fixture.env })
  asker = await run.consumer('claude-asker')
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const joined = (answer: { items: ReadonlyArray<Record<string, any>> }): string => answer.items.filter((item) => item.type === 'text').map((item) => item.text as string).join('')
const calls = async (): Promise<readonly LedgerEntry[]> => await modelsHook<readonly LedgerEntry[]>(run.app, 'calls')
const status = async (): Promise<ClaudeCodeStatus | undefined> => await claudeHook<ClaudeCodeStatus | undefined>(run.app, 'status')
const view = async (): Promise<ClaudeCodeView> => await claudeHook<ClaudeCodeView>(run.app, 'view')
const rows = async (): Promise<string[]> => await run.app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string }> } }).__orivonDevIntegrations.entries().map((row) => row.id))
const placeFirst = async (): Promise<void> => {
  const placed = await seam<{ ok: boolean, reason?: string }>(run.app, 'place', ROW_ID, 'LLM_0_1', 0)
  if (!placed.ok) throw new Error(`the row was not placed first: ${JSON.stringify(placed)}`)
}

it('[app:claude-code-api-key-login-is-refused] a Claude Code signed in with an API key is refused when the person connects it: no row, no provider, no session, and the words say which login it is', async () => {
  fixture.configure(API_KEY_LOGIN)
  const refused = await claudeHook<ConnectResult>(run.app, 'connect')
  expect(refused).toMatchObject({ ok: false, code: 'api-key-login' })
  expect(refused.ok ? '' : refused.words).toMatch(/API key/)
  expect(await view()).toMatchObject({ connected: false, sessions: 0 })
  expect(await status()).toBeUndefined()
  expect(await rows()).not.toContain(ROW_ID)
  expect(existsSync(join(profileOf(run.app), 'claude-code-connection.json'))).toBe(false)
  expect(fixture.starts(), 'only the checks ran: no conversation was started').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-streams-an-answer] an integration that declares LLM_0_1 reads the answer the person\'s own Claude Code streamed, with its usage and stop, and the program was started with fixed flags and an allowed environment only', async () => {
  fixture.configure(MAX_PLAN)
  const connected = await claudeHook<ConnectResult>(run.app, 'connect')
  expect(connected).toMatchObject({ ok: true, view: { connected: true, state: 'connected', lastCheck: { ok: true, plan: 'max', version: '2.1.296', pathKind: 'test-program' } } })
  expect(await rows()).toContain(ROW_ID)
  await placeFirst()
  const connectedAt = JSON.parse(readFileSync(join(profileOf(run.app), 'claude-code-connection.json'), 'utf8')) as Record<string, unknown>
  expect(Object.keys(connectedAt)).toEqual(['version', 'connectedAt'])

  const answer = await run.chat(asker, 'script:plain')
  expect(answer.error).toBeNull()
  expect(joined(answer)).toBe('Hello, world')
  expect(answer.items.filter((item) => item.type === 'usage').length).toBeGreaterThan(0)
  expect(answer.final).toMatchObject({ stopReason: 'end', usage: { outputTokens: expect.any(Number) } })
  expect((await run.state('a')).started, 'the scripted model was not asked: the person\'s Claude Code answered').toEqual([])

  const [start] = fixture.starts()
  expect(fixture.starts()).toHaveLength(1)
  expect(start?.args).toEqual(expect.arrayContaining(['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--strict-mcp-config', '--no-session-persistence']))
  expect(start?.envNames.filter((name) => /^(ANTHROPIC|CLAUDE|AWS|AZURE|GOOGLE|OPENAI|GITHUB|NODE_OPTIONS|ELECTRON)/.test(name)), 'no credential or runtime variable of the browser reaches the program').toEqual([])
  expect(start?.configMode, 'the file that holds the bridge token is the person\'s alone').toBe(0o600)
  const entry = (await calls()).at(-1)
  expect(entry).toMatchObject({ provider: CLAUDE_CODE_ID, model: CLAUDE_MODELS[0]?.id, destination: CLAUDE_API_ORIGIN, outcome: 'end' })
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-report-and-profile-hold-no-content] the report\'s reading says what the connection is, by kinds and counts, and neither it, the call record nor the files of the profile hold a path, a token, an account or a word that was asked or answered', async () => {
  const reading = await status()
  expect(reading).toMatchObject({ kind: 'claude-code', billing: 'subscription', local: true, state: 'connected', calls: 1, outcomes: { end: 1 }, program: { pathKind: 'test-program', version: '2.1.296', login: 'ok', plan: 'max', sessions: 0 } })
  const everything = JSON.stringify([reading, await calls(), await claudeHook<ClaudeCodeView>(run.app, 'view')])
  expect(everything).not.toMatch(/script:plain|Hello|Answer briefly|claude-code-fixture|fixture\.json|person@example|org-1|Bearer|127\.0\.0\.1/)
  const profile = profileOf(run.app)
  for (const name of ['claude-code-connection.json', 'model-calls.json']) {
    const text = existsSync(join(profile, name)) ? readFileSync(join(profile, name), 'utf8') : ''
    expect(text, `${name} holds no content`).not.toMatch(/script:plain|Hello|person@example|claude-code-fixture|Bearer/)
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-tool-call-round-trips-through-the-bridge] a tool the program calls ends the turn as a toolCall item, and the next respond of the same conversation carries the result into the same process, which finishes its answer', async () => {
  fixture.forget()
  const first = await run.chat(asker, 'script:tool', { tool: true, conversationId: 'cc-1' })
  expect(first.error).toBeNull()
  const call = first.items.find((item) => item.type === 'toolCall')
  expect(call).toMatchObject({ type: 'toolCall', name: 'get_time', id: expect.any(String) })
  expect(first.final).toMatchObject({ stopReason: 'tool' })
  expect(joined(first)).toBe('Calling the tool.')
  const pid = fixture.starts()[0]?.pid ?? 0
  expect(alive(pid), 'the program waits for the answer to its call').toBe(true)

  const second = await run.chat(asker, 'unused', {
    tool: true,
    conversationId: 'cc-1',
    input: JSON.stringify([
      { role: 'user', parts: [{ type: 'text', text: 'script:tool' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'Calling the tool.' }, { type: 'toolCall', id: call?.['id'], name: call?.['name'], arguments: call?.['arguments'] }] },
      { role: 'tool', toolCallId: call?.['id'], parts: [{ type: 'text', text: 'It is noon.' }] }
    ])
  })
  expect(second.error).toBeNull()
  expect(joined(second)).toBe('The tools said: It is noon.')
  expect(second.final).toMatchObject({ stopReason: 'end' })
  expect(fixture.starts().map((start) => start.pid), 'both turns ran in one process').toEqual([pid])
  expect((await view()).sessions).toBe(1)
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-pictures-reach-the-program] a picture in the message of the person\'s integration, or in the result of a tool the program called, reaches the program as the picture it is, so the program can answer about what it shows', async () => {
  fixture.forget()
  const asked = await run.chat(asker, 'What is this?', { image: true, conversationId: 'cc-pic-1' })
  expect(asked.error).toBeNull()
  expect(joined(asked)).toBe('You said: What is this? <picture image/png 8 bytes>')
  expect(fixture.turns().at(-1)?.pictures, 'the program was given the picture in the message').toEqual([{ mediaType: 'image/png', bytes: 8 }])

  fixture.forget()
  const first = await run.chat(asker, 'script:tool', { tool: true, conversationId: 'cc-pic-2' })
  const call = first.items.find((item) => item.type === 'toolCall')
  expect(first.final).toMatchObject({ stopReason: 'tool' })
  const second = await run.chat(asker, 'unused', {
    tool: true,
    conversationId: 'cc-pic-2',
    input: JSON.stringify([
      { role: 'user', parts: [{ type: 'text', text: 'script:tool' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'Calling the tool.' }, { type: 'toolCall', id: call?.['id'], name: call?.['name'], arguments: call?.['arguments'] }] },
      { role: 'tool', toolCallId: call?.['id'], parts: [{ type: 'text', text: 'The page.' }, { type: 'image', mediaType: 'image/png' }] }
    ])
  })
  expect(second.error).toBeNull()
  expect(joined(second), 'the program got the picture beside the text of the tool\'s result').toBe('The tools said: The page.<picture image/png 8 bytes>')
  expect(fixture.starts(), 'in the program that waited for the result').toHaveLength(1)
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-says-a-thought-it-does-not-share] a thinking block the program prints with none of the model\'s words reaches the integration as one reasoning item with no text before the answer, and one that has its words as the reasoning it gave, and no signature reaches the integration or the record', async () => {
  fixture.forget()
  const withheld = await run.chat(asker, 'script:thinking', { conversationId: 'cc-thinking-1' })
  expect(withheld.error).toBeNull()
  expect(withheld.items.map((item) => item.type)).toEqual(['reasoning', 'text', 'text', 'text', 'usage'])
  expect(withheld.items[0]).toEqual({ type: 'reasoning', text: '' })
  expect(joined(withheld)).toBe('Hello, world')
  expect(withheld.final).toMatchObject({ stopReason: 'end' })

  fixture.forget()
  const worded = await run.chat(asker, 'script:thinking-words', { conversationId: 'cc-thinking-2' })
  expect(worded.error).toBeNull()
  expect(worded.items.filter((item) => item.type === 'reasoning')).toEqual([{ type: 'reasoning', text: 'I should ' }, { type: 'reasoning', text: 'greet.' }])
  expect(joined(worded)).toBe('Hello, world')
  expect(JSON.stringify([withheld, worded, await calls()]), 'no signature and no word of the thinking is in what the record holds').not.toMatch(/fixture-signature/)
  expect(JSON.stringify(await calls()), 'the record holds no word of the thinking').not.toMatch(/I should|greet/)
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-slash-commands-never-reach-the-program] a message that begins with a slash, as the first turn or as a later one, is answered as plain words: the program is started with the flag that turns its commands off, is given the text framed, and runs no command', async () => {
  fixture.forget()
  const first = await run.chat(asker, '/config permissionMode=acceptEdits model=opus', { conversationId: 'cc-slash' })
  expect(first.error).toBeNull()
  expect(joined(first)).toBe('You said: User: /config permissionMode=acceptEdits model=opus')
  expect(first.final).toMatchObject({ stopReason: 'end' })
  const [start] = fixture.starts()
  expect(start?.args, 'no slash command or skill of the program can be run').toContain('--disable-slash-commands')
  expect(start?.args.join(' '), 'the instructions are in a file, not in the command line').not.toContain('Answer briefly.')
  expect(start?.instructions).toBe('Answer briefly.')

  const second = await run.chat(asker, 'unused', {
    conversationId: 'cc-slash',
    input: JSON.stringify([
      { role: 'user', parts: [{ type: 'text', text: '/config permissionMode=acceptEdits model=opus' }] },
      { role: 'assistant', parts: [{ type: 'text', text: joined(first) }] },
      { role: 'user', parts: [{ type: 'text', text: '  /help' }] }
    ])
  })
  expect(second.error).toBeNull()
  expect(joined(second)).toBe('You said: User:   /help')
  expect(fixture.starts().map((each) => each.pid), 'both turns ran in one process').toEqual([start?.pid])
  expect(fixture.turns().map((turn) => turn.text)).toEqual(['User: /config permissionMode=acceptEdits model=opus', 'User:   /help'])
  expect(fixture.turns().filter((turn) => turn.command), 'the program was given no command').toEqual([])
  expect((await status())?.program.sessionsRefused, 'nothing was refused').toEqual({})
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-cancel-ends-the-process-and-its-children] an integration that leaves its stream ends the program and the program it started, on this system, and the connection is not marked as failing', async () => {
  fixture.forget()
  const left = await run.chat(asker, 'script:hang', { stopAfter: 1 })
  expect(left.items).toEqual([{ type: 'text', text: 'Starting' }])
  const pid = fixture.starts()[0]?.pid ?? 0
  expect(pid).toBeGreaterThan(0)
  expect(await waitFor(() => pidOf(fixture.grandchild) > 0)).toBe(true)
  const child = pidOf(fixture.grandchild)
  expect(await gone(pid), 'the program is gone').toBe(true)
  expect(await gone(child), 'what the program started is gone too').toBe(true)
  expect((await calls()).at(-1)).toMatchObject({ provider: CLAUDE_CODE_ID, outcome: 'cancelled' })
  expect((await status())?.state, 'the person ending a call says nothing against the connection').toBe('connected')
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-usage-limit-walks-on-before-the-first-item] a spent plan answers unavailable with the reason usage-limit before any item and the next provider answers; the next good answer clears it', async () => {
  await run.reset()
  const walked = await run.chat(asker, 'script:plan-limit')
  expect(joined(walked), 'the second provider answered').toBe('Hello, world')
  expect(walked.error).toBeNull()
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
  expect((await calls()).find((entry) => entry.provider === CLAUDE_CODE_ID && entry.outcome === 'usage-limit')).toBeDefined()
  expect(await status()).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })

  await claudeHook<void>(run.app, 'resume')
  await run.reset()
  const recovered = await run.chat(asker, 'script:plain')
  expect(joined(recovered)).toBe('Hello, world')
  expect((await run.state('a')).started).toEqual([])
  expect((await status())?.state).toBe('connected')
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-spent-plan-rests-until-asked-again] a spent plan is not asked again until the time the page names or the person asks: a call in between is answered usage-limit before any program is started, moves neither that time nor the failures, is counted in the report, and the next provider answers', async () => {
  fixture.forget()
  await run.reset()
  expect(joined(await run.chat(asker, 'script:plan-limit')), 'the plan is spent: the next provider answered').toBe('Hello, world')
  expect(fixture.starts(), 'the call that found the plan spent started the program').toHaveLength(1)
  const resting = await view()
  expect(resting).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })
  expect(resting.retryAt, 'the page names a time').toBeGreaterThan(Date.now())
  const before = (await status())?.outcomes['usage-limit']

  await run.reset()
  const held = await run.chat(asker, 'script:plain')
  expect(joined(held), 'the next provider answered').toBe('Hello, world')
  expect(held.error).toBeNull()
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
  expect(fixture.starts(), 'no program was started for the held call').toHaveLength(1)
  expect(await view(), 'a held call moves neither the time nor the state').toMatchObject({ state: 'usage-limit', retryAt: resting.retryAt })
  expect((await calls()).at(-1)).toMatchObject({ provider: CLAUDE_CODE_ID, outcome: 'usage-limit', inputTokens: 0, outputTokens: 0 })
  expect((await status())?.outcomes['usage-limit'], 'the report counts it').toBe((before ?? 0) + 1)

  await claudeHook<CheckSummary>(run.app, 'check')
  expect(await view(), 'Check again ends the rest').toMatchObject({ state: 'connected' })
  await run.reset()
  const asked = await run.chat(asker, 'script:plain')
  expect(joined(asked)).toBe('Hello, world')
  expect((await run.state('a')).started, 'Claude answered again').toEqual([])
  expect(fixture.starts(), 'the program was started for it').toHaveLength(2)
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-login-is-checked-before-each-session] a login that became an API key after the connect is refused when the next session would start: the program is never given a conversation, and the call walks on', async () => {
  await run.reset()
  fixture.forget()
  fixture.configure(API_KEY_LOGIN)
  const walked = await run.chat(asker, 'script:plain')
  expect(joined(walked), 'the second provider answered').toBe('Hello, world')
  expect(fixture.starts(), 'no conversation was started').toEqual([])
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
  expect(await status()).toMatchObject({ state: 'needs-sign-in', program: { login: 'api-key-login' } })
  const summary = await claudeHook<CheckSummary>(run.app, 'check')
  expect(summary).toMatchObject({ ok: false, code: 'api-key-login' })
  fixture.configure(MAX_PLAN)
  expect(await claudeHook<CheckSummary>(run.app, 'check')).toMatchObject({ ok: true })
  expect((await status())?.state).toBe('connected')
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-refuses-a-program-that-lists-commands] a program whose first event lists a slash command or a skill although it was started without them is ended and counted by that reason in the report, with the commands it listed named nowhere', async () => {
  await run.reset()
  fixture.forget()
  const before = (await status())?.program.sessionsRefused ?? {}
  const open = (await view()).sessions
  try {
    fixture.configure(MAX_PLAN, { slashCommands: ['config', 'help'], skills: ['review'] })
    await run.chat(asker, 'script:plain', { conversationId: 'cc-refused' })
    expect((await calls()).filter((entry) => entry.provider === CLAUDE_CODE_ID).at(-1), 'the call to the program ended as refused').toMatchObject({ outcome: 'rejected' })
    expect(fixture.turns().filter((turn) => turn.command), 'the framed turn was no command').toEqual([])
    const reading = await status()
    expect(reading?.program.sessionsRefused, 'one more session was refused, for that reason alone').toEqual({ ...before, 'slash-commands-listed': (before['slash-commands-listed'] ?? 0) + 1 })
    expect(JSON.stringify(reading)).not.toMatch(/"config"|"help"|"review"/)
    expect((await view()).sessions, 'the refused session was ended: only the conversations kept before remain').toBe(open)
    const pid = fixture.starts()[0]?.pid ?? 0
    expect(await gone(pid), 'the program is gone').toBe(true)
  } finally {
    fixture.configure(MAX_PLAN)
  }

  await run.reset()
  const recovered = await run.chat(asker, 'script:plain')
  expect(joined(recovered)).toBe('Hello, world')
  expect((await status())?.state).toBe('connected')
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-disconnect-takes-everything-away] disconnecting ends every session, removes the row, the provider, the record and the kept flag, and the next call is answered by the next provider', async () => {
  fixture.forget()
  await run.chat(asker, 'script:plain', { conversationId: 'cc-2' })
  const [open] = fixture.starts()
  expect(open, 'a conversation is open').toBeDefined()
  expect(alive(open?.pid ?? 0)).toBe(true)
  await claudeHook<void>(run.app, 'disconnect')
  expect(await gone(open?.pid ?? 0), 'the open session ended with the disconnect').toBe(true)
  expect(await view()).toMatchObject({ connected: false, sessions: 0 })
  expect(await status()).toBeUndefined()
  expect(await rows()).not.toContain(ROW_ID)
  expect(existsSync(join(profileOf(run.app), 'claude-code-connection.json'))).toBe(false)
  expect((await calls()).filter((entry) => entry.provider === CLAUDE_CODE_ID)).toEqual([])
  await run.reset()
  const after = await run.chat(asker, 'script:plain')
  expect(joined(after)).toBe('Hello, world')
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
}, QA_TEST_TIMEOUT_MS)
