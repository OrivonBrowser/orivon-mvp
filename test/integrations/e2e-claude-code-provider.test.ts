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
// a program that thinks for longer than the interval of the quiet is told to the integration by usage items before the thought ends, and counted in the report once
// (the think lasts 8 seconds: this shows the item arrives in the quiet, and the router's 60 seconds of idle time are held by `standard-router-keep-alive.test.ts`, with the clock moved);
// the same for a program that reports retrying a request by itself, counted in the report one by one and by its word for why;
// the report's reading and the profile hold no path, token or content; a message that begins with a slash reaches the program as words, never as one
// of its commands, and a program that lists commands is refused and counted; the models an integration is offered are the ones the program itself lists (asked once, with
// the locked-down flags and no prompt), a call that names none runs with the program's own `default`, and a program that lists none leaves the three aliases it always had;
// opening the Models page makes the program list its models, and the page can ask again; the model the person chooses for the connection is what a call
// that names none runs, a call that names one still gets it, and a choice the program no longer lists is not applied and is said not to be listed; the effort
// the person chooses is the `--effort` the program is started with when the model that runs takes it, and the report says it as a level and a count, never
// as the id of a model;
// disconnecting ends every session and removes the row and the provider.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-claude-code-provider.test.ts
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { LedgerEntry } from '../../src/main/standards/model-providers/call-ledger.js'
import type { CheckSummary, ClaudeCodeStatus, ClaudeCodeView, ConnectResult } from '../../src/main/standards/claude-code/claude-code-service.js'
import { detectionArguments } from '../../src/main/standards/claude-code/launch-args.js'
import type { ClaudeModelList } from '../../src/main/standards/claude-code/model-list.js'
import type { ModelRowView } from '../../src/main/standards/models-view.js'
import { CLAUDE_CODE_ID, CLAUDE_API_ORIGIN, CLAUDE_MODELS, DETECT_TIMEOUT_MS } from '../../src/main/standards/claude-code/limits.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { API_KEY_LOGIN, MAX_PLAN, RECORDED_MODELS, alive, claudeHook, fixtureFiles, gone, pidOf } from './claude-code-support.js'
import type { FixtureFiles } from './claude-code-support.js'
import { hook as modelsHook } from './model-provider-support.js'
import { ASK_CODE, launchModels, modelWhen } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { seam } from './install-seam-support.js'
import { listedModels, modelsRequest, openModels, rowListed } from './models-page-support.js'
import { callCode } from './use-support.js'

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
  // Windows has no owner, group and other bits to read back: it reports 0o666 for any file it can write, and a file's access there is its ACL.
  if (process.platform !== 'win32') expect(start?.configMode, 'the file that holds the bridge token is the person\'s alone').toBe(0o600)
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

it('[app:claude-code-keeps-a-long-thought-alive] a program that thinks with no word shared for longer than the interval of the quiet sends the integration a usage item before the thought ends, so the router\'s idle time never runs out on a model at work, the answer is the same as without it, and the report counts the answer once and holds no word of it', async () => {
  fixture.forget()
  const before = (await status())?.program.answersKeptAlive ?? 0
  const long = await run.chat(asker, 'script:thinking-for:8', { conversationId: 'cc-thinking-long' })
  expect(long.error).toBeNull()
  const kinds = long.items.map((item) => item.type)
  expect(kinds.indexOf('usage'), 'the first item is a usage item, sent in the quiet').toBe(0)
  expect(kinds.indexOf('usage'), 'and it comes before the thought is told').toBeLessThan(kinds.indexOf('reasoning'))
  expect(joined(long)).toBe('Hello, world')
  expect(long.final).toMatchObject({ stopReason: 'end' })
  expect(kinds.at(-1)).toBe('usage')
  const counts = long.items.flatMap((item) => item.type === 'usage' ? [item['usage'] as { inputTokens: number, outputTokens: number }] : [])
  expect(counts.every((count, at) => at === 0 || (count.inputTokens >= (counts[at - 1]?.inputTokens ?? 0) && count.outputTokens >= (counts[at - 1]?.outputTokens ?? 0))), 'no count is lower than the one before it').toBe(true)
  expect((await status())?.program.answersKeptAlive).toBe(before + 1)
  expect(JSON.stringify(await status()), 'the reading names no word of the answer').not.toMatch(/Hello|thinking-for/)
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-keeps-an-answer-alive-through-retries] a program that reports retrying a request of its own for longer than the interval of the quiet sends the integration a usage item before the answer starts, the answer is the same as without the retries, and the report counts each retry by the program\'s word for why and names no word of the answer', async () => {
  fixture.forget()
  const before = (await status())?.program
  const retried = await run.chat(asker, 'script:retry-for:7', { conversationId: 'cc-retries' })
  expect(retried.error).toBeNull()
  const kinds = retried.items.map((item) => item.type)
  expect(kinds.indexOf('usage'), 'the first item is a usage item, sent while the program retried').toBe(0)
  expect(kinds.filter((kind) => kind === 'usage'), 'one in the quiet, one at the end').toHaveLength(2)
  expect(joined(retried)).toBe('Hello, world')
  expect(retried.final).toMatchObject({ stopReason: 'end' })
  const after = (await status())?.program
  expect(after?.apiRetries).toBe((before?.apiRetries ?? 0) + 7)
  expect(after?.apiRetriesBy).toEqual({ overloaded: (before?.apiRetriesBy['overloaded'] ?? 0) + 4, rate_limit: (before?.apiRetriesBy['rate_limit'] ?? 0) + 3 })
  expect(after?.answersKeptAlive).toBe((before?.answersKeptAlive ?? 0) + 1)
  expect(JSON.stringify(await status()), 'the reading names no word of the answer or of the retries').not.toMatch(/Hello|retry-for|retry-1/)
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
  const recorded = (await calls()).length
  const left = await run.chat(asker, 'script:hang', { stopAfter: 1 })
  expect(left.items).toEqual([{ type: 'text', text: 'Starting' }])
  const pid = fixture.starts()[0]?.pid ?? 0
  expect(pid).toBeGreaterThan(0)
  expect(await waitFor(() => pidOf(fixture.grandchild) > 0)).toBe(true)
  const child = pidOf(fixture.grandchild)
  expect(await gone(pid), 'the program is gone').toBe(true)
  expect(await gone(child), 'what the program started is gone too').toBe(true)
  // The call is entered in the ledger once the program is dropped, which ends it on this system and so comes after both are gone.
  expect(await waitFor(async () => (await calls()).length > recorded), 'the call is entered in the ledger').toBe(true)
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

/** The models an integration of the person's reads from `models()` of the connection that answers first, here the person's Claude Code. */
const describedModels = async (): Promise<Array<Record<string, unknown>>> => JSON.parse((await callCode(asker.site, asker.view, ASK_CODE, 'describeModels', []) as { value: string }).value) as Array<Record<string, unknown>>
/** The `--model` the program was last started with. */
const lastModel = (): string | undefined => { const args = fixture.starts().at(-1)?.args ?? []; return args[args.indexOf('--model') + 1] }

it('[app:claude-code-lists-the-models-the-program-offers] the models an integration reads from the person\'s Claude Code are the ones the program itself lists, asked with the locked-down flags and no prompt before any conversation, each as an entry of LLM_0_1 and nothing more, and the report says where they came from and which one a call that names none uses', async () => {
  fixture.forget()
  fixture.configure(MAX_PLAN, { models: RECORDED_MODELS })
  const detected = await claudeHook<ClaudeModelList>(run.app, 'detectAgain')
  expect(detected).toMatchObject({ source: 'detected', why: '', defaultId: 'default' })
  expect(fixture.asks(), 'the program was asked once').toHaveLength(1)
  expect(fixture.asks()[0]?.args, 'with the flags of a session that lock it down, no prompt, no model and no tool').toEqual(detectionArguments())
  expect(fixture.asks()[0]?.envNames.filter((name) => /^(ANTHROPIC|CLAUDE|AWS|AZURE|GOOGLE|OPENAI|GITHUB|NODE_OPTIONS|ELECTRON)/.test(name)), 'and the environment of a session').toEqual([])
  expect(fixture.starts(), 'no conversation was started to ask').toEqual([])
  expect(await gone(fixture.asks()[0]?.pid ?? 0), 'the program was ended once it had answered').toBe(true)

  const listed = await describedModels()
  expect(listed.map((model) => model.id)).toEqual(['default', 'opus', 'claude-fable-5-2', 'sonnet', 'haiku', 'fable', 'claude-haiku-4-5-20251001', 'claude-sonnet-5', 'claude-opus-5', 'claude-fable-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6'])
  for (const model of listed) expect(Object.keys(model).sort(), 'an entry of LLM_0_1 and nothing the program said besides').toEqual(['contextTokens', 'id', 'images', 'name', 'outputTokens', 'tools'])
  expect(listed[0]).toMatchObject({ id: 'default', name: 'Default (recommended)', tools: true, images: true })
  expect(JSON.stringify(listed)).not.toMatch(/Best for everyday|supportedEffortLevels|resolvedModel/)
  expect(fixture.asks(), 'listing again asks nothing').toHaveLength(1)

  const reading = await status()
  expect(reading).toMatchObject({ models: 14, program: { modelsFrom: 'detected', modelsFallback: '', defaultModel: 'default' } })
  expect(JSON.stringify(reading), 'no word of what the program said of its models').not.toMatch(/Best for everyday|Efficient for routine|Default \(recommended\)|claude-opus-5-5/)
  expect((await view()).modelList.models, 'the page and the screens that choose a model read the same list').toHaveLength(14)
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-runs-a-call-that-names-no-model-with-the-programs-default] a call that names no model starts the person\'s Claude Code with the model the program itself calls default, a call that names a model it lists starts it with that one, one that names a model it does not list is refused before any program is started, and the call record names the model it ran', async () => {
  fixture.forget()
  await run.reset()
  const unnamed = await run.chat(asker, 'script:plain')
  expect(unnamed.error).toBeNull()
  expect(joined(unnamed)).toBe('Hello, world')
  expect(lastModel(), 'the program\'s own default').toBe('default')
  expect((await calls()).at(-1)).toMatchObject({ provider: CLAUDE_CODE_ID, model: 'default', outcome: 'end' })
  expect(fixture.starts().at(-1)?.args, 'no effort is passed when none was chosen').not.toContain('--effort')

  const named = await run.chat(asker, 'script:plain', { model: 'claude-opus-4-7' })
  expect(named.error).toBeNull()
  expect(lastModel()).toBe('claude-opus-4-7')
  expect((await calls()).at(-1)).toMatchObject({ model: 'claude-opus-4-7', outcome: 'end' })

  const started = fixture.starts().length
  const refused = await run.chat(asker, 'script:plain', { model: 'gpt-9' })
  expect(refused.error, 'a model the program does not list is refused').not.toBeNull()
  expect(fixture.starts(), 'before any program was started').toHaveLength(started)
  expect(JSON.stringify(await calls())).not.toMatch(/gpt-9/)
  expect((await status())?.program.efforts, 'every call is counted by the effort it ran with, none here').toMatchObject({ none: expect.any(Number) })
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-lists-its-three-aliases-when-the-program-lists-none] a program that does not answer the question, in the time allowed or at all, leaves the integration the three models the connection always had, a call that names none runs with sonnet, and the report says why the list fell back', async () => {
  try {
    fixture.forget()
    fixture.configure(MAX_PLAN, { models: 'silent' })
    const asked = Date.now()
    const silent = await claudeHook<ClaudeModelList>(run.app, 'detectAgain')
    expect(Date.now() - asked, 'it waited the time allowed').toBeGreaterThanOrEqual(DETECT_TIMEOUT_MS - 500)
    expect(silent).toMatchObject({ source: 'fallback', why: 'timeout', defaultId: 'sonnet' })
    expect(await gone(fixture.asks()[0]?.pid ?? 0), 'the program that said nothing was ended').toBe(true)
    expect((await describedModels()).map((model) => model.id)).toEqual(CLAUDE_MODELS.map((model) => model.id))
    expect(await status()).toMatchObject({ models: 3, program: { modelsFrom: 'fallback', modelsFallback: 'timeout', defaultModel: 'fallback' } })
    expect((await run.chat(asker, 'script:plain')).error).toBeNull()
    expect(lastModel(), 'a call that names none runs with sonnet, as before').toBe('sonnet')
    expect(fixture.asks(), 'a program that gave no list is not started again for the next call').toHaveLength(1)

    fixture.configure(MAX_PLAN, { models: 'exit' })
    expect(await claudeHook<ClaudeModelList>(run.app, 'detectAgain')).toMatchObject({ source: 'fallback', why: 'no-answer' })
    fixture.configure(MAX_PLAN)
    expect(await claudeHook<ClaudeModelList>(run.app, 'detectAgain')).toMatchObject({ source: 'fallback', why: 'refused' })
  } finally {
    fixture.configure(MAX_PLAN)
  }
}, QA_TEST_TIMEOUT_MS)

/** The `--effort` the program was last started with. */
const lastEffort = (): string | undefined => { const args = fixture.starts().at(-1)?.args ?? []; return args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined }
const choose = async (page: Page, body: Record<string, unknown>): Promise<unknown> => await modelsRequest(page, { type: 'choose', connectionId: CLAUDE_CODE_ID, ...body })
/** The row of the connection once the page is told what `ok` wants of it: what the program lists reaches it after the program answered. */
async function rowWhen (page: Page, ok: (row: ModelRowView) => boolean): Promise<ModelRowView> {
  let row: ModelRowView | undefined
  const found = await waitFor(async () => { row = await rowListed(page, CLAUDE_CODE_ID); return ok(row) }, 20_000)
  expect(found, `the row read: ${JSON.stringify(row?.choice)} with ${String(row?.models.length)} models`).toBe(true)
  return row as ModelRowView
}
const withoutModel = (id: string): unknown[] => (RECORDED_MODELS as Array<{ value: string }>).filter((model) => model.value !== id)
const connectionFile = (): Record<string, unknown> => JSON.parse(readFileSync(join(profileOf(run.app), 'claude-code-connection.json'), 'utf8')) as Record<string, unknown>

it('[app:claude-code-models-page-asks-the-program-for-its-models] opening the Models page makes a connected Claude Code list the models it offers, once, and the row carries each with what the program says of it and the efforts it takes; the page can ask again, and a connection that is not there is told so', async () => {
  await claudeHook<void>(run.app, 'disconnect')
  fixture.forget()
  fixture.configure(MAX_PLAN, { models: RECORDED_MODELS })
  expect(await claudeHook<ConnectResult>(run.app, 'connect')).toMatchObject({ ok: true })
  await placeFirst()
  expect(fixture.asks(), 'connecting asks the program nothing').toHaveLength(0)

  const page = await openModels(run)
  const row = await rowWhen(page, (each) => each.models.length === 14)
  expect(fixture.asks(), 'opening the page asked it once').toHaveLength(1)
  expect(row.models.map((model) => model.id)).toEqual(['default', 'opus', 'claude-fable-5-2', 'sonnet', 'haiku', 'fable', 'claude-haiku-4-5-20251001', 'claude-sonnet-5', 'claude-opus-5', 'claude-fable-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6'])
  expect(row.models[0]).toMatchObject({ id: 'default', name: 'Default (recommended)', description: expect.stringMatching(/Best for everyday/), effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] })
  expect(row.models.find((model) => model.id === 'claude-haiku-4-5-20251001')?.effortLevels, 'a model that takes no effort offers none').toEqual([])
  expect(row.models.find((model) => model.id === 'claude-opus-4-6')?.effortLevels, 'one that takes no xhigh does not list it').toEqual(['low', 'medium', 'high', 'max'])
  expect(row).toMatchObject({ program: { modelsFrom: 'detected' }, choice: { model: null, effort: null, defaultModel: 'default', modelListed: true, effortListed: true } })
  expect(JSON.stringify(row), 'what the program resolved the default to stays out of the page').not.toMatch(/resolvedModel|claude-opus-5-5/)

  await listedModels(page)
  expect(fixture.asks(), 'reading the list again asks nothing').toHaveLength(1)
  expect(await modelsRequest(page, { type: 'detectAgain' })).toEqual({ ok: true })
  expect(fixture.asks(), 'asking again asks the program again').toHaveLength(2)
  expect(await gone(fixture.asks()[1]?.pid ?? 0), 'and ends it once it has answered').toBe(true)
  expect(fixture.starts(), 'no conversation was started to ask').toEqual([])
  await page.close()
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-model-chosen-is-what-a-call-that-names-none-runs] the model the person chooses for their Claude Code is the one a call that names none starts it with, a call that names a model still gets that one, a model the program does not list is refused, a choice the program stops listing is not applied and the page and the report say so, and clearing it returns to the default', async () => {
  const page = await openModels(run)
  await rowWhen(page, (row) => row.models.length === 14)
  expect(await choose(page, { model: 'gpt-9' })).toMatchObject({ ok: false, reason: 'unknown-model', words: expect.stringMatching(/not on the connection/) })
  expect(await choose(page, {}), 'nothing to change is no request').toMatchObject({ ok: false, reason: 'invalid-request' })
  expect(await choose(page, { model: 7 }), 'a model is text').toMatchObject({ ok: false, reason: 'invalid-request' })
  expect(await choose(page, { connectionId: 'gone', model: 'sonnet' } as Record<string, unknown>)).toMatchObject({ ok: false })
  expect((await rowListed(page, CLAUDE_CODE_ID)).choice, 'a refusal changes nothing').toMatchObject({ model: null })

  expect(await choose(page, { model: 'claude-opus-4-7' })).toEqual({ ok: true })
  expect((await rowListed(page, CLAUDE_CODE_ID)).choice).toMatchObject({ model: 'claude-opus-4-7', effort: null, modelListed: true })
  expect(connectionFile(), 'the choice is kept with the connection and nothing else is added').toMatchObject({ version: 1, model: 'claude-opus-4-7' })
  expect(Object.keys(connectionFile()).sort()).toEqual(['connectedAt', 'model', 'version'])

  fixture.forget()
  await run.reset()
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect(lastModel(), 'a call that names none runs the chosen model').toBe('claude-opus-4-7')
  expect((await calls()).at(-1)).toMatchObject({ provider: CLAUDE_CODE_ID, model: 'claude-opus-4-7', outcome: 'end' })
  expect((await run.chat(asker, 'script:plain', { model: 'sonnet' })).error).toBeNull()
  expect(lastModel(), 'a call that names a model keeps it').toBe('sonnet')
  expect((await status())?.choice).toEqual({ model: 'listed', effort: 'default' })

  fixture.configure(MAX_PLAN, { models: withoutModel('claude-opus-4-7') })
  expect(await modelsRequest(page, { type: 'detectAgain' })).toEqual({ ok: true })
  const stale = await rowWhen(page, (row) => row.models.length === 13)
  expect(stale.choice, 'the page is told the choice is not on the list now, and which model runs instead').toMatchObject({ model: 'claude-opus-4-7', modelListed: false, defaultModel: 'default' })
  expect((await run.chat(asker, 'script:plain')).error, 'a choice the program no longer lists is no error').toBeNull()
  expect(lastModel(), 'the call runs as if none were chosen').toBe('default')
  expect((await status())?.choice, 'the report says it is not listed, and not which model').toEqual({ model: 'not-listed', effort: 'default' })
  expect(JSON.stringify(await status())).not.toMatch(/claude-opus-4-7/)

  fixture.configure(MAX_PLAN, { models: RECORDED_MODELS })
  expect(await modelsRequest(page, { type: 'detectAgain' })).toEqual({ ok: true })
  await rowWhen(page, (row) => row.models.length === 14 && row.choice.modelListed)
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect(lastModel(), 'listed again, the choice applies again').toBe('claude-opus-4-7')

  expect(await choose(page, { model: null })).toEqual({ ok: true })
  expect((await rowListed(page, CLAUDE_CODE_ID)).choice).toMatchObject({ model: null, modelListed: true })
  expect(Object.keys(connectionFile()).sort(), 'the file holds none').toEqual(['connectedAt', 'version'])
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect(lastModel()).toBe('default')
  expect((await status())?.choice).toEqual({ model: 'none', effort: 'default' })
  await page.close()
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-effort-chosen-reaches-the-program] the effort the person chooses for their Claude Code is the --effort the program is started with when the model that runs takes it, one the model does not take is refused when named and left out when the model changes, and the report says the level and counts the calls by it without naming a model', async () => {
  const page = await openModels(run)
  await rowWhen(page, (row) => row.models.length === 14)
  const before = (await status())?.program
  expect(await choose(page, { effort: 'turbo' }), 'an effort is a level').toMatchObject({ ok: false, reason: 'invalid-request' })
  expect(await choose(page, { model: 'claude-haiku-4-5-20251001', effort: 'high' }), 'a model that takes none').toMatchObject({ ok: false, reason: 'no-effort', words: expect.stringMatching(/takes no such effort/) })
  expect(await choose(page, { model: 'claude-opus-4-6', effort: 'xhigh' }), 'a level the model does not list').toMatchObject({ ok: false, reason: 'no-effort' })
  expect(await choose(page, { effort: 'xhigh' }), 'the default model takes it').toEqual({ ok: true })
  expect((await rowListed(page, CLAUDE_CODE_ID)).choice).toMatchObject({ model: null, effort: 'xhigh', effortListed: true })
  expect(connectionFile()).toMatchObject({ effort: 'xhigh' })

  fixture.forget()
  await run.reset()
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect(lastModel()).toBe('default')
  expect(lastEffort(), 'the chosen effort is the one the program is started with').toBe('xhigh')
  expect((await run.chat(asker, 'script:plain', { model: 'claude-opus-4-7' })).error).toBeNull()
  expect(lastEffort(), 'a model the call names that takes it').toBe('xhigh')
  expect((await run.chat(asker, 'script:plain', { model: 'claude-opus-4-6' })).error).toBeNull()
  expect(lastModel()).toBe('claude-opus-4-6')
  expect(lastEffort(), 'a model the call names that takes no xhigh runs with its own').toBeUndefined()
  expect(await status()).toMatchObject({ choice: { model: 'none', effort: 'xhigh' }, program: { efforts: { xhigh: 2, none: (before?.efforts?.['none'] ?? 0) + 1 }, effortsDropped: (before?.effortsDropped ?? 0) + 1 } })

  expect(await choose(page, { model: 'claude-opus-4-6' })).toEqual({ ok: true })
  expect((await rowListed(page, CLAUDE_CODE_ID)).choice, 'a model that takes none of it leaves the effort out, which is no error').toMatchObject({ model: 'claude-opus-4-6', effort: null })
  expect(await choose(page, { effort: 'max' })).toEqual({ ok: true })
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect([lastModel(), lastEffort()], 'a call that names none runs the chosen model at the chosen effort').toEqual(['claude-opus-4-6', 'max'])
  expect(JSON.stringify(await status()), 'the report holds a level and counts, never the model chosen').not.toMatch(/claude-opus-4-6/)

  expect(await choose(page, { model: null, effort: null })).toEqual({ ok: true })
  expect((await rowListed(page, CLAUDE_CODE_ID)).choice).toMatchObject({ model: null, effort: null })
  expect(Object.keys(connectionFile()).sort()).toEqual(['connectedAt', 'version'])
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect([lastModel(), lastEffort()], 'cleared, the program decides').toEqual(['default', undefined])
  expect((await status())?.choice).toEqual({ model: 'none', effort: 'default' })
  expect(await modelsRequest(page, { type: 'choose', connectionId: CLAUDE_CODE_ID, model: 'sonnet' })).toEqual({ ok: true })
  await claudeHook<void>(run.app, 'disconnect')
  expect(await modelsRequest(page, { type: 'choose', connectionId: CLAUDE_CODE_ID, effort: 'low' }), 'a connection that is gone cannot be chosen for').toMatchObject({ ok: false, reason: 'unknown-connection' })
  expect(await modelsRequest(page, { type: 'detectAgain' })).toMatchObject({ ok: false, reason: 'unknown-connection' })
  fixture.configure(MAX_PLAN, { models: RECORDED_MODELS })
  expect(await claudeHook<ConnectResult>(run.app, 'connect')).toMatchObject({ ok: true })
  await placeFirst()
  expect(connectionFile(), 'a connection made again holds no choice of the one before').not.toHaveProperty('model')
  await page.close()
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
