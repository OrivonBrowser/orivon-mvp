// A page that answers RELAY_0_1@meters.eth by asking METER_0_1@meters.eth for the same request, so a metered group can be watched being
// spent by an integration that serves a site: `relay` asks inside the call it answers, `window.relayOwn` on the integration's own
// behalf. Both answer what the meter answered, or the words `refused: <code>` when the browser refused the ask.
const METER = 'METER_0_1@meters.eth'

async function spend (use, request) {
  try {
    const handle = await use(METER)
    if (handle === null) return { text: 'refused: no-handle' }
    return await handle.spend(request)
  } catch (error) {
    return { text: `refused: ${error?.code ?? 'error'}` }
  }
}

window.orivonIntegration.provide('RELAY_0_1@meters.eth', {
  relay: (context, request) => spend(context.use, request)
})
window.relayOwn = (request) => spend(window.orivonIntegration.use, request)
