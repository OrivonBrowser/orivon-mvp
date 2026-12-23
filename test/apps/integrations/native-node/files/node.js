// A network node that answers LLM_0_1 through a program on this computer, `orivonIntegration.native`. It reads no meaning in a conversation: the last text of the request is an order.
// `say <text>` sends one line to a program and answers what came back; `run <command>` runs one declared command to its end; `start <command>` leaves one running whose first
// line holds the ids of its processes, and `stop` closes it. An order the browser refuses is answered `refused: <code> <platformCode>`.
const native = window.orivonIntegration.native
const MODEL = { id: 'fixture', name: 'Fixture', contextTokens: 8192, outputTokens: 1024, tools: false, images: false }
let held

const refusal = (error) => `refused: ${error?.code ?? 'error'}${error?.platformCode === undefined ? '' : ` ${error.platformCode}`}`

const ORDERS = {
  say: async (text) => {
    const connection = await native.connect({ program: 'shell', command: 'echo' })
    const reader = connection.lines.getReader()
    await connection.send(text)
    const { value } = await reader.read()
    await connection.close()
    return `${value}|${(await connection.closed).code}`
  },
  run: async (command) => {
    const connection = await native.connect({ program: 'shell', command })
    const lines = []
    for await (const line of connection.lines) lines.push(line)
    return `${lines.join('/')}|${(await connection.closed).code}`
  },
  start: async (command) => {
    held = await native.connect({ program: 'shell', command })
    const reader = held.lines.getReader()
    const { value } = await reader.read()
    reader.releaseLock()
    return value
  },
  stop: async () => {
    await held.close()
    return `stopped ${(await held.closed).code}`
  }
}

/** The order in a request, or a throw of what LLM_0_1 says to refuse: it is checked before a program is asked for. */
function orderOf (request) {
  const refuse = (code) => { throw Object.assign(new Error('this request is not one it answers'), { code }) }
  const last = request.input.at(-1)
  if (last?.role !== 'user' || (request.tools ?? []).length > 0 || request.input.some((message) => message.role === 'tool' || message.parts.some((part) => part.type !== 'text' || typeof part.text !== 'string'))) refuse('invalid')
  if (request.model !== undefined && request.model !== MODEL.id) refuse('unavailable')
  const [order, ...rest] = last.parts[0].text.split(' ')
  return Object.hasOwn(ORDERS, order) ? async () => await ORDERS[order](rest.join(' ')) : async () => 'no such order'
}

window.orivonIntegration.provide('LLM_0_1', {
  models: async () => [MODEL],
  respond: (_context, request) => (async function * () {
    const text = await orderOf(request)().catch(refusal)
    yield { type: 'text', text }
    return { stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 } }
  })()
})
