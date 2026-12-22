// A network node that answers NATIVE_CHAT_0_1@native.eth through a program on this computer, `orivonIntegration.native`. `say` sends one line and
// answers what came back; `ask` fills a command's slots; `start` leaves a program running whose first line is the id of a process it started, and
// `stop` closes it. Each answers `refused: <code> <platformCode>` when the browser refuses.
const native = window.orivonIntegration.native
let held

const refused = (error) => ({ text: `refused: ${error?.code ?? 'error'}${error?.platformCode === undefined ? '' : ` ${error.platformCode}`}` })

async function readAll (connection) {
  const lines = []
  for await (const line of connection.lines) lines.push(line)
  return lines
}

window.orivonIntegration.provide('NATIVE_CHAT_0_1@native.eth', {
  say: async (context, text) => {
    try {
      const connection = await native.connect({ program: 'shell', command: 'echo' })
      const reader = connection.lines.getReader()
      await connection.send(text)
      const { value } = await reader.read()
      await connection.close()
      const end = await connection.closed
      return { text: `${value}|${end.code}` }
    } catch (error) {
      return refused(error)
    }
  },
  ask: async (context, command, word, file) => {
    try {
      const slots = command === 'show' ? { word, file } : undefined
      const connection = await native.connect({ program: 'shell', command, ...(slots === undefined ? {} : { slots }) })
      const lines = await readAll(connection)
      return { text: `${lines.join('/')}|${(await connection.closed).code}` }
    } catch (error) {
      return refused(error)
    }
  },
  start: async () => {
    try {
      held = await native.connect({ program: 'shell', command: 'tree' })
      const reader = held.lines.getReader()
      const { value } = await reader.read()
      reader.releaseLock()
      return { text: value }
    } catch (error) {
      return refused(error)
    }
  },
  stop: async () => {
    await held.close()
    return { text: `stopped ${(await held.closed).code}` }
  }
})
