// The hidden host of the fixture Account. It shares a session with the panel, so a message the panel puts on the channel reaches it,
// and a value it keeps in storage is the panel's to read.
const CHANNEL = 'panel-fixture'
const state = { heard: [] }
window.hostState = () => state
localStorage.setItem('host-wrote', 'yes')

const channel = new BroadcastChannel(CHANNEL)
channel.onmessage = (event) => {
  const type = event.data?.type
  if (typeof type !== 'string') return
  state.heard.push(type)
  if (type === 'hello') channel.postMessage({ type: 'hello-ack' })
}

// What a spec asks of the host's `orivonIntegration.secrets`: `op` is available, encrypt or decrypt, and bytes go in and come out as plain arrays.
window.probeSecrets = async ({ op, bytes }) => {
  const secrets = window.orivonIntegration?.secrets
  if (secrets === undefined) return { ok: false, code: 'no secrets' }
  try {
    if (op === 'available') return { ok: true, value: await secrets.available() }
    return { ok: true, value: Array.from(await secrets[op](Uint8Array.from(bytes))) }
  } catch (error) {
    return { ok: false, code: typeof error?.code === 'string' ? error.code : String(error) }
  }
}
