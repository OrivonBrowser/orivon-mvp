// A program that stands in for the person's Claude Code in the package's tests, and never is it. It speaks what the real one was measured speaking on its standard input
// and output alone: `--version`, `auth status --json`, and with `-p` the stream-json conversation. A session is told the instructions and the name of a tool server in
// `initialize`, reaches the server by `mcp_message` requests answered on its input, is set by `apply_flag_settings` and `get_settings`, and prints `system/init`,
// `stream_event`, `assistant` and `result` lines. Started as `node fixture.mjs --fixture-config <file> <the real flags>`; the config file (rewritten by a test between
// calls) says what to be:
//   { version, auth: { ...what `auth status --json` prints }, record: <file the start-up facts are appended to>, turns: <file each user turn it reads is appended to>,
//     asks: <file each model question is appended to>, ignoreEffort, apiKeySource, serverFails, slashCommands and skills (what its init lists, whatever the flags say) }
// Like the real one, it lists no slash command and no skill when started with `--disable-slash-commands`, and answers a turn that begins with a slash as the command it
// names unless that flag is given. A user turn is a string or content blocks; any other shape of a block, or an empty text block, is answered with the 400 the service gives.
// Which script runs is named by the user's text, as in `test/integrations/claude-code-fixture.mjs`: `script:plain`, `script:tool`, `script:two-tools`, `script:hang`,
// `script:plan-limit`, `script:no-model`, `script:signed-out`, `script:crash`, `script:long:<n>`, `script:thinking`, `script:thinking-words`, `script:thinking-for:<n>`, `script:retry-for:<n>`
// and `script:abandon` (a tool call it takes back before it is answered); any other text is answered `You said: <text>`.
//
// A question of which models it offers is a session started with `initialize` and no tool server: it is answered by `config.models`: an array of entries (after a line that
// is not a response), absent (an error response), 'silent', 'exit', 'oversize' or 'garbage'.
import { appendFileSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const argv = process.argv.slice(2)
const at = argv.indexOf('--fixture-config')
const config = at >= 0 ? JSON.parse(readFileSync(argv[at + 1], 'utf8')) : {}
const args = at >= 0 ? [...argv.slice(0, at), ...argv.slice(at + 2)] : argv
const version = config.version ?? '2.1.296'
const flag = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined }
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)
const slashDisabled = args.includes('--disable-slash-commands')
const COMMANDS = ['config', 'help', 'model', 'usage']
const SKILLS = ['review']

if (args.includes('--version')) {
  console.log(`${version} (Claude Code)`)
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'status') {
  const auth = config.auth ?? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'person@example.test', orgId: 'org', orgName: 'Org', subscriptionType: 'max' }
  console.log(JSON.stringify(auth))
  process.exit(auth.loggedIn === true ? 0 : 1)
}

const allowsAll = (flag('--allowedTools') ?? '') === 'mcp__orivon'
const out = (requestId, response) => emit({ type: 'control_response', response: { request_id: requestId, ...response } })
let applied = {}
let systemPrompt = null

/** How the fixture says it was given a picture: its kind and the length of what the base64 decodes to. */
const saw = (mediaType, data) => `<picture ${mediaType} ${Buffer.from(data, 'base64').byteLength} bytes>`

let rpcId = 0
let asked = 0
const waiting = new Map()
/** Sends one `mcp_message` to the tool server and resolves with the server's answer. */
function rpc (method, params, notify = false) {
  const requestId = `mcp-${++asked}`
  const message = notify ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id: ++rpcId, method, params }
  emit({ type: 'control_request', request_id: requestId, request: { subtype: 'mcp_message', server_name: 'orivon', message } })
  return new Promise((resolve) => { waiting.set(requestId, resolve) })
}

let tools = []
async function connect () {
  await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version } })
  await rpc('notifications/initialized', {}, true)
  tools = (await rpc('tools/list', {})).result.tools.map((tool) => tool.name)
}

let messages = 0
let initialised = false
// The real program prints a message's first count (the one `message_start` has) in its `assistant` events and the final one in `message_delta`.
const usage = (output, cacheRead = 0) => ({ input_tokens: 10, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 0 })

function startMessage () {
  const id = `msg_${process.pid}_${++messages}`
  emit({ type: 'stream_event', event: { type: 'message_start', message: { id, role: 'assistant', usage: usage(1) } } })
  return id
}
function text (id, pieces, index = 0) {
  emit({ type: 'stream_event', event: { type: 'content_block_start', index, content_block: { type: 'text', text: '' } } })
  for (const piece of pieces) emit({ type: 'stream_event', event: { type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } } })
  emit({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'text', text: pieces.join('') }], usage: usage(1), stop_reason: null } })
}
/** A thinking block: with `words` the model's own, in pieces, `gapMs` apart; with none, two pieces with no words and then the signature, as the real program prints it. */
async function thinking (id, words = ['', ''], gapMs = 0) {
  emit({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } } })
  for (const piece of words) {
    emit({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: piece } } })
    if (gapMs > 0) await new Promise((resolve) => setTimeout(resolve, gapMs))
  }
  emit({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'fixture-signature' } } })
  emit({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'thinking', thinking: words.join(''), signature: 'fixture-signature' }], usage: usage(1), stop_reason: null } })
  emit({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } })
}
/** The program waiting to retry a request `count` times, a second apart: one `api_retry` line each time and nothing else, an overloaded service and a rate limit in turn. */
async function retrying (count) {
  for (let attempt = 1; attempt <= count; attempt += 1) {
    const limited = attempt % 2 === 0
    emit({ type: 'system', subtype: 'api_retry', attempt, max_retries: 10, retry_delay_ms: 1000, error_status: limited ? 429 : 529, error: limited ? 'rate_limit' : 'overloaded', session_id: 'fixture', uuid: `retry-${attempt}` })
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
function end (id, said, stop = 'end_turn') {
  emit({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: stop }, usage: usage(4) } })
  emit({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', utilization: 0.17 } })
  emit({ type: 'result', subtype: 'success', is_error: false, stop_reason: stop, result: said, usage: usage(4), num_turns: 1 })
}
function failure (status, said, apiError) {
  emit({ type: 'result', subtype: 'success', is_error: true, api_error_status: status, ...(apiError === undefined ? {} : { api_error: apiError }), result: said, usage: usage(0) })
}

async function callTools (id, count) {
  const names = tools.length > 0 ? tools : ['none']
  const uses = Array.from({ length: count }, (_, index) => ({ id: `toolu_${process.pid}_${messages}_${index}`, name: `mcp__orivon__${names[index % names.length]}` }))
  for (const [index, use] of uses.entries()) emit({ type: 'stream_event', event: { type: 'content_block_start', index: index + 1, content_block: { type: 'tool_use', id: use.id, name: use.name } } })
  emit({ type: 'assistant', message: { id, role: 'assistant', content: uses.map((use) => ({ type: 'tool_use', id: use.id, name: use.name, input: { query: 'time' } })), usage: usage(1), stop_reason: 'tool_use' } })
  emit({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: usage(6, 7) } })
  // The real program allows a tool only when `--allowedTools` covers it.
  const answers = await Promise.all(uses.map(async (use) => allowsAll ? (await rpc('tools/call', { name: use.name.slice('mcp__orivon__'.length), arguments: { query: 'time' }, _meta: { 'claudecode/toolUseId': use.id } })).result : { content: [{ type: 'text', text: 'denied' }] }))
  return answers.map((answer) => answer.content.map((block) => block.type === 'image' ? saw(block.mimeType, block.data) : block.text).join(''))
}

async function answer (prompt, pictures = []) {
  const command = prompt.trimStart().startsWith('/')
  if (config.turns !== undefined) appendFileSync(config.turns, `${JSON.stringify({ pid: process.pid, text: prompt, command, ...(pictures.length === 0 ? {} : { pictures }) })}\n`)
  if (command) {
    const name = prompt.trim().split(/\s/)[0]
    const said = slashDisabled ? `${name} isn't available in this environment.` : `Ran the local command ${name}`
    const id = startMessage()
    text(id, [said])
    return end(id, said)
  }
  if (prompt.includes('script:crash')) {
    process.stderr.write('Error: the program crashed\n')
    process.exit(1)
  }
  const retries = /script:retry-for:(\d+)/.exec(prompt)
  if (retries !== null) await retrying(Number(retries[1]))
  const id = startMessage()
  if (prompt.includes('script:signed-out')) return failure(401, 'Invalid API key · Please run /login')
  if (prompt.includes('script:no-model')) return failure(404, 'model not found: the plan does not include it')
  if (prompt.includes('script:plan-limit')) return failure(429, "You've hit your session limit", 'usage_limit_reached')
  if (prompt.includes('script:throttled')) return failure(429, "API Error: the server is temporarily limiting requests (rate_limit)")
  const long = /script:long:(\d+)/.exec(prompt)
  if (long !== null) {
    text(id, Array.from({ length: Number(long[1]) }, () => 'abcdefghij'))
    return end(id, 'long')
  }
  if (prompt.includes('script:thinking')) {
    const seconds = /script:thinking-for:(\d+)/.exec(prompt)
    if (seconds !== null) await thinking(id, Array.from({ length: Number(seconds[1]) }, () => ''), 1000)
    else await thinking(id, prompt.includes('script:thinking-words') ? ['I should ', 'greet.'] : undefined)
    text(id, ['Hello', ', ', 'world'], 1)
    return end(id, 'Hello, world')
  }
  if (prompt.includes('script:abandon')) {
    text(id, ['Calling the tool.'])
    const use = { id: `toolu_${process.pid}_abandoned`, name: `mcp__orivon__${tools[0]}` }
    emit({ type: 'assistant', message: { id, role: 'assistant', content: [{ type: 'tool_use', id: use.id, name: use.name, input: {} }], usage: usage(1), stop_reason: 'tool_use' } })
    const requestId = rpcId + 1
    void rpc('tools/call', { name: tools[0], arguments: {}, _meta: { 'claudecode/toolUseId': use.id } })
    await new Promise((resolve) => setTimeout(resolve, 100))
    await rpc('notifications/cancelled', { requestId }, true)
    const after = startMessage()
    text(after, ['Gave up.'])
    return end(after, 'done')
  }
  if (prompt.includes('script:plain') || retries !== null) {
    text(id, ['Hello', ', ', 'world'])
    return end(id, 'Hello, world')
  }
  if (prompt.includes('script:hang')) {
    text(id, ['Starting'])
    return await new Promise(() => {})
  }
  if (prompt.includes('script:tool') || prompt.includes('script:two-tools')) {
    text(id, ['Calling the tool.'])
    const results = await callTools(id, prompt.includes('script:two-tools') ? 2 : 1)
    const second = startMessage()
    text(second, [`The tools said: ${results.join(' | ')}`])
    return end(second, 'done')
  }
  const said = `You said: ${prompt}${pictures.map((picture) => ` <picture ${picture.mediaType} ${picture.bytes} bytes>`).join('')}`
  text(id, [said])
  end(id, said)
}

/** The text of a turn and its pictures, or why the service would refuse it: only the blocks the real program takes pass. */
function readTurn (content) {
  if (typeof content === 'string') return { prompt: content, pictures: [] }
  const pictures = []
  let prompt = ''
  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text !== '') prompt += block.text
    else if (block?.type === 'image' && block.source?.type === 'base64' && typeof block.source.media_type === 'string' && typeof block.source.data === 'string') pictures.push({ mediaType: block.source.media_type, bytes: Buffer.from(block.source.data, 'base64').byteLength })
    else return { refused: 'messages: content blocks must be text with some text in it, or base64 images' }
  }
  return { prompt, pictures }
}

/** The control requests of the browser: the start of a session, the model question and the settings. */
function control (message) {
  const { request, request_id: id } = message
  if (request.subtype === 'initialize') {
    if (request.sdkMcpServers === undefined) return question(id)
    systemPrompt = request.systemPrompt ?? null
    if (config.record !== undefined) appendFileSync(config.record, `${JSON.stringify({ pid: process.pid, args, envNames: Object.keys(process.env).sort(), instructions: systemPrompt, servers: request.sdkMcpServers })}\n`)
    return connect().then(() => out(id, { subtype: 'success', response: { models: Array.isArray(config.models) ? config.models : [] } }))
  }
  if (request.subtype === 'apply_flag_settings') {
    // An unknown effort is silently ignored, as measured.
    applied = { model: request.settings.model, ...(config.ignoreEffort === true ? { effort: 'high' } : { effort: request.settings.effortLevel }) }
    if (config.record !== undefined) appendFileSync(config.record, `${JSON.stringify({ pid: process.pid, settings: request.settings })}\n`)
    return out(id, { subtype: 'success' })
  }
  if (request.subtype === 'get_settings') return out(id, { subtype: 'success', response: { applied } })
  return out(id, { subtype: 'error', error: 'Unsupported control request' })
}

/** The model question: `initialize` and no turn. */
function question (id) {
  if (config.asks !== undefined) appendFileSync(config.asks, `${JSON.stringify({ pid: process.pid, args, envNames: Object.keys(process.env).sort() })}\n`)
  if (config.models === 'silent') return
  if (config.models === 'exit') process.exit(0)
  if (config.models === 'oversize') {
    for (let piece = 0; piece < 40; piece += 1) emit({ type: 'system', subtype: 'notice', text: 'x'.repeat(64 * 1024) })
    return
  }
  if (Array.isArray(config.models)) {
    emit({ type: 'system', subtype: 'status', status: 'ready' })
    return out(id, { subtype: 'success', response: { commands: [], agents: [], models: config.models, claude_code_version: version } })
  }
  if (config.models === 'garbage') return out(id, { subtype: 'success', response: { models: 'not a list' } })
  out(id, { subtype: 'error', error: 'Unsupported control request: initialize' })
}

const lines = createInterface({ input: process.stdin })
let chain = Promise.resolve()
lines.on('line', (line) => {
  if (line.trim() === '') return
  const parsed = JSON.parse(line)
  // An answer to one of this program's own requests arrives while a turn is under way, so it is taken at once.
  if (parsed.type === 'control_response') {
    waiting.get(parsed.response.request_id)?.(parsed.response.response?.mcp_response)
    waiting.delete(parsed.response.request_id)
    return
  }
  if (parsed.type === 'control_request') return void control(parsed)
  chain = chain.then(async () => {
    const turn = readTurn(parsed.message.content)
    if (!initialised) {
      initialised = true
      emit({ type: 'system', subtype: 'init', session_id: 'fixture', tools: tools.map((name) => `mcp__orivon__${name}`), mcp_servers: [{ name: 'orivon', status: config.serverFails === true ? 'failed' : 'connected' }], slash_commands: config.slashCommands ?? (slashDisabled ? [] : COMMANDS), skills: config.skills ?? (slashDisabled ? [] : SKILLS), model: applied.model ?? 'unknown', permissionMode: flag('--permission-mode'), apiKeySource: config.apiKeySource ?? 'none', claude_code_version: version })
    }
    if (turn.refused !== undefined) return failure(400, turn.refused)
    await answer(turn.prompt, turn.pictures)
  })
})
lines.on('close', () => process.exit(0))
