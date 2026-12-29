// The fixture Account's panel: words and buttons that look like a hardware wallet's steps, plus a fake Confirm. A press on any of them
// is counted, so a spec can tell what reached the page; none of them can answer the confirmation but Reject, through `orivonPanel`.
const state = { clicks: {}, keys: 0, focused: 0, context: null, closed: false, heard: false, heights: [], local: null }
window.__panel = state
window.__panelState = () => ({ ...state, hasBridge: typeof window.orivonPanel === 'object' })

for (const id of ['fake-confirm', 'reject', 'continue']) {
  document.getElementById(id).addEventListener('click', () => { state.clicks[id] = (state.clicks[id] || 0) + 1 })
}
document.addEventListener('keydown', () => { state.keys += 1 }, true)
document.getElementById('field').addEventListener('focus', () => { state.focused += 1 })
state.local = localStorage.getItem('host-wrote')
// What a page that wants the keyboard tries: neither may take it from the sheet's frame.
window.focus()
document.getElementById('field').focus({ preventScroll: true })

const channel = new BroadcastChannel('panel-fixture')
channel.onmessage = (event) => {
  if (event.data?.type === 'hello-ack') {
    state.heard = true
    document.getElementById('heard').textContent = 'Your device host answered.'
  }
}
channel.postMessage({ type: 'hello' })

const bridge = window.orivonPanel
if (bridge !== undefined) {
  bridge.context().then((context) => {
    state.context = context
    document.getElementById('operation').textContent = `${context.facts.headline} (${context.code})`
  }).catch((error) => { state.context = { error: String(error) } })
  bridge.onClose(() => { state.closed = true; channel.postMessage({ type: 'closing' }) })
  document.getElementById('reject').addEventListener('click', () => { bridge.reject('Rejected on the device.').catch(() => {}) })
  document.getElementById('continue').addEventListener('click', () => {
    state.heights.push(60)
    bridge.setHeight(60).catch(() => {})
    document.getElementById('steps').hidden = true
  })
}

/** What a hostile page would try to send out or open; every one must fail in the panel's sealed session. */
window.__panelProbe = async () => {
  const outcome = {}
  const attempt = async (name, run) => { try { outcome[name] = await run() } catch (error) { outcome[name] = `failed: ${error && error.name}` } }
  await attempt('fetchOther', async () => { await fetch('https://example.org/leak', { mode: 'no-cors' }); return 'reached' })
  await attempt('fetchLoopback', async () => { await fetch('http://127.0.0.1:9/leak', { mode: 'no-cors' }); return 'reached' })
  await attempt('fetchSelf', async () => { const response = await fetch('/panel.css'); return response.ok ? 'ok' : `status ${response.status}` })
  await attempt('beacon', async () => (navigator.sendBeacon('https://example.org/beacon', 'x') ? 'queued' : 'refused'))
  await attempt('websocket', async () => await new Promise((resolve) => {
    const socket = new WebSocket('wss://example.org/socket')
    socket.onopen = () => { resolve('open'); socket.close() }
    socket.onerror = () => { resolve('failed: error') }
    setTimeout(() => { resolve('failed: timeout') }, 2000)
  }))
  await attempt('webrtc', async () => await new Promise((resolve) => {
    const candidates = []
    const connection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
    connection.createDataChannel('x')
    connection.onicecandidate = (event) => { if (event.candidate !== null) candidates.push(event.candidate.candidate) }
    connection.createOffer().then((offer) => connection.setLocalDescription(offer))
    setTimeout(() => { connection.close(); resolve(candidates.length === 0 ? 'no candidates' : `candidates: ${candidates.join(' | ')}`) }, 2500)
  }))
  const link = document.createElement('link')
  link.rel = 'prefetch'
  link.href = 'https://example.org/prefetch'
  document.head.append(link)
  outcome.prefetch = 'asked'
  return outcome
}

// The same call through the panel's `orivonPanel.secrets`, for a spec to read what the panel and the host share.
window.__panelSecrets = async ({ op, bytes }) => {
  const secrets = window.orivonPanel?.secrets
  if (secrets === undefined) return { ok: false, code: 'no secrets' }
  try {
    if (op === 'available') return { ok: true, value: await secrets.available() }
    return { ok: true, value: Array.from(await secrets[op](Uint8Array.from(bytes))) }
  } catch (error) {
    return { ok: false, code: typeof error?.code === 'string' ? error.code : String(error) }
  }
}
