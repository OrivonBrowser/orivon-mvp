// A page that answers LLM_0_1 from a script instead of a model, so a spec can say exactly what it will read. It reaches no network and
// holds no key. README.md has the format of a script. `window.nodeName` (a.js or b.js, loaded first) tells two copies of the page apart;
// `window.nodeState()` is what happened to this one, for a spec to read with the host seam's `call`.
;(function () {
  const CODE = 'LLM_0_1'
  // Copy b reads images with the small model too, so a request copy a refuses for it is one the next model in the person's order can take.
  const MODELS = [
    { id: 'scripted-small', name: 'Scripted small', contextTokens: 8192, outputTokens: 1024, tools: true, images: window.nodeName === 'b' },
    { id: 'scripted-large', name: 'Scripted large', contextTokens: 200000, outputTokens: 8192, tools: true, images: true }
  ]
  const DEFAULT_MODEL = 'scripted-large'
  const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/
  const PARTS = { user: ['text', 'image'], assistant: ['text', 'toolCall'], tool: ['text', 'image'] }

  /** The scripts a request names with `script:<name>` as its last text, and the ones `mode` forces. */
  const SCRIPTS = {
    plain: { steps: [{ text: 'Hello' }, { text: ', ' }, { text: 'world' }], stop: 'end' },
    tool: { steps: [{ reasoning: 'I should look that up.' }, { toolCall: { id: 'call-1', name: '$tool', arguments: '{}' } }], stop: 'tool' },
    length: { steps: [{ text: 'It was a long' }, { text: ' story that' }], stop: 'length' },
    refused: { steps: [], stop: 'refused' },
    usage: { steps: [{ text: 'One' }, { usage: { inputTokens: 5, outputTokens: 1 } }, { text: ' two' }, { usage: { inputTokens: 5, outputTokens: 2 } }], stop: 'end', usage: { inputTokens: 5, outputTokens: 2 } },
    slow: { steps: [{ text: 'First' }, { wait: 2000 }, { text: ' second' }], stop: 'end' },
    hang: { steps: [{ text: 'Starting' }, { wait: 600000 }], stop: 'end' },
    'fail-before': { steps: [{ fail: 'unavailable' }], stop: 'end' },
    'fail-after': { steps: [{ text: 'Start' }, { fail: 'unavailable' }], stop: 'end' }
  }
  const FORCED = { refuse: 'fail-before', drop: 'fail-after' }

  /** By a model's own id, the maker's public id and name this copy says the model is. */
  let known = {}
  const listed = () => MODELS.map((model) => Object.hasOwn(known, model.id) ? { ...model, known: known[model.id] } : model)

  const state = { name: window.nodeName, started: [], cancelled: [], left: [], requests: [] }
  let mode = 'serve'
  let queue = []

  window.nodeState = () => state
  window.resetNodeState = () => { state.started.length = 0; state.cancelled.length = 0; state.left.length = 0; state.requests.length = 0; return true }
  /** 'serve', 'refuse' (every call fails before its first item) or 'drop' (every call fails after its first). */
  window.setMode = (next) => { mode = next; return mode }
  /** The scripts the next calls answer from, one each, in order; a call after the last answers as it would have. */
  window.queueScripts = (scripts) => { queue = [...scripts]; return queue.length }

  /** Says which model each of these is, to `models`; an id left out says nothing. */
  window.setKnown = (next) => { known = { ...next }; return true }

  const refuse = (code, message) => Object.assign(new Error(message), { code })

  /** Resolves after `ms`, or at once when the browser withdraws the call. */
  const pause = (ms, signal) => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  })

  const texts = (message) => message.parts.filter((part) => part.type === 'text' && typeof part.text === 'string').map((part) => part.text)

  /** The one payload each kind of part holds, and no other field: src/main/standards/model-providers/request-rules.ts holds the same table, and a test holds the two to each other. */
  const PART_FIELDS = { text: ['text'], image: ['mediaType', 'data'], toolCall: ['id', 'name', 'arguments'] }
  const ALL_PART_FIELDS = ['text', 'mediaType', 'data', 'id', 'name', 'arguments']

  /** Throws `invalid` for a request that breaks the rules of the code, whatever model is behind it. */
  function validate (request) {
    const input = request.input
    if (input.length === 0) throw refuse('invalid', 'there is nothing to answer')
    if (input[input.length - 1].role === 'assistant') throw refuse('invalid', 'the conversation ends on the assistant')
    for (const message of input) {
      if (message.role === 'tool' && (message.toolCallId === undefined || message.toolCallId === '')) throw refuse('invalid', 'a tool message names the call it answers')
      for (const part of message.parts) {
        if (!Object.hasOwn(PART_FIELDS, part.type) || !PARTS[message.role].includes(part.type)) throw refuse('invalid', `a ${message.role} message has no ${part.type} part`)
        const held = ALL_PART_FIELDS.filter((field) => part[field] !== undefined)
        if (PART_FIELDS[part.type].some((field) => !held.includes(field))) throw refuse('invalid', `a ${part.type} part is missing its payload`)
        if (held.some((field) => !PART_FIELDS[part.type].includes(field))) throw refuse('invalid', `a ${part.type} part holds more than its payload`)
      }
    }
    for (const tool of request.tools ?? []) {
      if (!TOOL_NAME.test(tool.name)) throw refuse('invalid', 'a tool name is letters, digits, _ and -')
      let parameters
      try { parameters = JSON.parse(tool.parameters) } catch { throw refuse('invalid', 'the parameters of a tool are JSON') }
      if (typeof parameters !== 'object' || parameters === null || Array.isArray(parameters)) throw refuse('invalid', 'the parameters of a tool are a JSON object')
    }
  }

  /** The model the request is for, or `unavailable` when this provider does not serve it, and `invalid` for what that model cannot do. */
  function modelOf (request) {
    const model = MODELS.find((candidate) => candidate.id === (request.model ?? DEFAULT_MODEL))
    if (model === undefined) throw refuse('unavailable', 'this provider does not serve that model')
    if ((request.tools ?? []).length > 0 && !model.tools) throw refuse('invalid', 'this model calls no tools')
    if (request.input.some((message) => message.parts.some((part) => part.type === 'image')) && !model.images) throw refuse('invalid', 'this model reads no images')
    return model
  }

  /** The script this call answers from: the one `mode` forces, the next one queued, the one the last text of the request names, or `plain`. */
  function pick (request) {
    if (mode !== 'serve') return SCRIPTS[FORCED[mode]]
    const queued = queue.shift()
    if (queued !== undefined) return queued
    const last = texts(request.input[request.input.length - 1])[0] ?? ''
    const named = /^script:([a-z-]+)$/.exec(last.trim())
    return named !== null && Object.hasOwn(SCRIPTS, named[1]) ? SCRIPTS[named[1]] : SCRIPTS.plain
  }

  const tokens = (characters) => Math.max(1, Math.ceil(characters / 4))

  function record (request, model) {
    const last = request.input[request.input.length - 1]
    state.requests.push({
      model: model.id,
      messages: request.input.length,
      last: texts(last).join('').slice(0, 200),
      lastFull: texts(last).join('').slice(0, 4000),
      allText: request.input.map((message) => texts(message).join('')).join('\n').slice(0, 20000),
      tools: (request.tools ?? []).map((tool) => tool.name),
      toolEnds: Object.fromEntries((request.tools ?? []).map((tool) => [tool.name, String(tool.description ?? '').slice(-400)])),
      images: request.input.reduce((count, message) => count + message.parts.filter((part) => part.type === 'image').length, 0),
      instructions: request.instructions === undefined ? 0 : request.instructions.length,
      instructionsFull: request.instructions === undefined ? '' : request.instructions.slice(0, 8000),
      conversationId: request.conversationId ?? null
    })
  }

  function respond (context, request) {
    state.started.push('respond')
    context.signal.addEventListener('abort', () => { state.cancelled.push('respond') }, { once: true })
    return (async function * () {
      try {
        validate(request)
        const model = modelOf(request)
        record(request, model)
        const script = pick(request)
        const sentIn = request.input.reduce((sum, message) => sum + texts(message).join('').length, request.instructions === undefined ? 0 : request.instructions.length)
        let wrote = 0
        let usage
        for (const step of script.steps) {
          if (context.signal.aborted) return { stopReason: 'cancelled', usage: { inputTokens: tokens(sentIn), outputTokens: tokens(wrote) } }
          if (step.fail !== undefined) throw refuse(step.fail, 'the script fails here')
          if (step.wait !== undefined) { await pause(step.wait, context.signal); continue }
          if (step.text !== undefined) { wrote += step.text.length; yield { type: 'text', text: step.text } }
          if (step.reasoning !== undefined) { wrote += step.reasoning.length; yield { type: 'reasoning', text: step.reasoning } }
          if (step.toolCall !== undefined) {
            const name = step.toolCall.name === '$tool' ? (request.tools?.[0]?.name ?? 'get_time') : step.toolCall.name
            wrote += step.toolCall.arguments.length
            yield { type: 'toolCall', id: step.toolCall.id, name, arguments: step.toolCall.arguments }
          }
          if (step.usage !== undefined) { usage = step.usage; yield { type: 'usage', usage: step.usage } }
        }
        if (context.signal.aborted) return { stopReason: 'cancelled', usage: { inputTokens: tokens(sentIn), outputTokens: tokens(wrote) } }
        return { stopReason: script.stop, usage: script.usage ?? usage ?? { inputTokens: tokens(sentIn), outputTokens: tokens(wrote) } }
      } finally {
        state.left.push('respond')
      }
    })()
  }

  window.scriptedModel = { MODELS, SCRIPTS, respond, models: listed }
  if (window.orivonIntegration !== undefined) {
    window.orivonIntegration.provide(CODE, {
      models: (context) => { state.started.push('models'); return listed() },
      respond
    })
  }
})()
