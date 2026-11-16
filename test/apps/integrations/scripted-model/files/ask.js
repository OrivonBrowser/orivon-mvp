// A page that asks LLM_0_1 on its own behalf (`context.use`, with the code declared in its `uses`) and reports what came back as JSON text, so a
// spec reads what an integration that is itself a caller sees of a streamed answer: its items in order with `for await`, then the final value.
const CODE = 'LLM_0_1'
const PIXEL = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const TOOL = { name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{},"additionalProperties":false}' }

/** An image part of `input` that names no bytes carries the pixel, since JSON text cannot hold bytes. */
const withPixels = (messages) => messages.map((message) => ({ ...message, parts: message.parts.map((part) => part.type === 'image' && part.data === undefined ? { ...part, data: PIXEL } : part) }))

window.orivonIntegration.provide('ASK_0_1@scripted-model.eth', {
  chat: async (context, prompt, options = {}) => {
    const seen = { items: [], final: null, error: null }
    try {
      const handle = await context.use(CODE)
      if (handle === null) return JSON.stringify({ ...seen, error: 'no-handle' })
      const parts = [{ type: 'text', text: prompt }]
      if (options.image === true) parts.push({ type: 'image', mediaType: 'image/png', data: PIXEL })
      const stream = handle.respond({
        ...(options.model === undefined ? {} : { model: options.model }),
        ...(options.tool === true ? { tools: [TOOL] } : {}),
        ...(options.maxOutputTokens === undefined ? {} : { maxOutputTokens: options.maxOutputTokens }),
        ...(options.conversationId === undefined ? {} : { conversationId: options.conversationId }),
        instructions: 'Answer briefly.',
        input: options.input === undefined ? [{ role: 'user', parts }] : withPixels(JSON.parse(options.input))
      })
      try {
        let leaving = false
        for await (const item of stream) {
          seen.items.push(item)
          // Leaving the loop is how an asker withdraws: the stream is cancelled and the provider is told to stop.
          if (options.stopAfter !== undefined && seen.items.length >= options.stopAfter) {
            leaving = true
            break
          }
        }
        if (!leaving) seen.final = await stream.result
      } finally {
        stream.cancel()
      }
    } catch (error) {
      seen.error = error?.code ?? String(error)
    }
    return JSON.stringify(seen)
  },
  describeModels: async (context) => {
    const handle = await context.use(CODE)
    return JSON.stringify(handle === null ? null : await handle.models())
  },
  holds: async (context) => {
    const handle = await context.use(CODE)
    return JSON.stringify(handle === null ? null : Object.keys(handle).filter((name) => name !== 'code').sort())
  }
})
