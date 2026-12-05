// A page that answers RELAY_0_1@swarm-relay.eth by asking SWARM_0_1 for the same file, so the space a Swarm read is kept in can be told apart by
// what the node is asked: `relay` asks inside the call it answers, so the read serves the site that called the relay, and `window.relayOwn` asks
// on the integration's own behalf. Both answer the file as text, or the words `refused: <code>` when the browser refused the ask.
const SWARM = 'SWARM_0_1'

async function read (use, reference, path) {
  try {
    const handle = await use(SWARM)
    if (handle === null) return 'refused: no-handle'
    const bytes = await handle.get(reference, path)
    return new TextDecoder().decode(bytes)
  } catch (error) {
    return `refused: ${error?.code ?? 'error'}`
  }
}

window.orivonIntegration.provide('RELAY_0_1@swarm-relay.eth', {
  relay: (context, reference, path) => read(context.use, reference, path)
})
window.relayOwn = (request) => read(window.orivonIntegration.use, request.reference, request.path)
