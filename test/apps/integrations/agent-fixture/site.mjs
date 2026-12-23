// The files of a site that offers an AI agent: the page of the seal probe (../seal-probe/), which tries to reach a loopback
// probe in every way a page can, declared as one `ai-agent` integration whose entry is a hidden page that holds the probe and
// answers its panel, and whose panel is a page that holds the probe too, so a spec can read what each of them reaches. The spec
// decides the name the site is published under and which agent it offers, so two sites can each offer one.
import { sealProbeFiles } from '../seal-probe/site.mjs'

const HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Agent host</title>
<textarea id="field" spellcheck="true"></textarea>
<script src="/probe.js"></script>
<script src="/host.js"></script>
`

const PANEL_PAGE = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Agent panel</title>
<link rel="stylesheet" href="/panel.css">
<main>
  <h1 id="title">Ask the agent</h1>
  <p id="heard" class="note">Waiting for the agent...</p>
  <input id="field" type="text" autocomplete="off" aria-label="Your question">
  <button id="ask" type="button">Ask</button>
  <p id="answer" class="note"></p>
  <button id="save" type="button">Save as a folder</button>
  <p id="saved" class="note"></p>
</main>
<script src="/probe.js"></script>
<script src="/panel.js"></script>
`

const PANEL_CSS = `body { margin: 0; padding: 16px; font: 14px system-ui, sans-serif; color: CanvasText; background: Canvas; }
h1 { font-size: 16px; margin: 0 0 12px; }
.note { color: GrayText; }
input { width: 100%; box-sizing: border-box; margin: 8px 0; padding: 6px 8px; }
button { padding: 6px 12px; }
`

const HOST_JS = `// The agent's hidden page: it answers its panel over a BroadcastChannel (what the panel asks comes back as an echo) and holds
// one code call in flight on request, so a spec can show what ends it.
const channel = new BroadcastChannel('agent-fixture')
const state = { heard: [], calls: [] }
window.hostState = () => state
window.hostHasPanelBridge = () => typeof window.orivonAgentPanel
localStorage.setItem('host-wrote', 'yes')

channel.onmessage = (event) => {
  const data = event.data
  if (data === null || typeof data !== 'object' || typeof data.type !== 'string') return
  state.heard.push(data.type)
  if (data.type === 'hello') channel.postMessage({ type: 'hello-ack' })
  if (data.type === 'ask') channel.postMessage({ type: 'echo', text: String(data.text) })
}

/** Starts the score of \`site\` through the standard and returns at once; \`hostState().calls\` says how it ended. */
window.holdCall = (site) => {
  const record = { site, outcome: 'pending' }
  state.calls.push(record)
  window.orivonIntegration.use('WEB3_SCORE_0_1')
    .then((handle) => handle === null ? Promise.reject(Object.assign(new Error('none'), { code: 'none' })) : handle.websiteScore(site))
    .then(() => { record.outcome = 'answered' }, (error) => { record.outcome = typeof (error && error.code) === 'string' ? error.code : 'unknown' })
  return 'started'
}
`

const ACT_JS = `
// Acting mode: the page declares a plan when it is told to and then makes the calls it is given through the integration surface, and
// reports, for each, the code of the refusal or the value it got. Bytes cross as hex since the spec's arguments are JSON.
const fromHex = (hex) => Uint8Array.from(hex.match(/../g) || [], (pair) => parseInt(pair, 16))
const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const revive = (value) => {
  if (Array.isArray(value)) return value.map(revive)
  if (value === null || typeof value !== 'object') return value
  if (typeof value.$hex === 'string') return fromHex(value.$hex)
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, revive(item)]))
}
const show = (value) => {
  if (value instanceof Uint8Array) return { $hex: toHex(value) }
  if (Array.isArray(value)) return value.map(show)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, show(item)]))
}
const codeOf = (error) => (error && typeof error.code === 'string' ? error.code : 'unknown')

window.act = async (job) => {
  const report = { members: Object.keys(window.orivonIntegration).sort(), plan: null, calls: [] }
  const agent = window.orivonIntegration.agent
  // \`readMode\` reads the mode as the page sees it: at the start, with an argument that would set it if the member took one, and after the plan.
  const readMode = async () => { try { return await agent.mode() } catch (error) { return 'error:' + codeOf(error) } }
  if (job.readMode === true) {
    report.agentMembers = agent === undefined ? null : Object.keys(agent).sort()
    if (agent !== undefined && typeof agent.mode === 'function') {
      report.modeAtStart = await readMode()
      try { report.modeWithArgument = await agent.mode('auto') } catch (error) { report.modeWithArgument = 'error:' + codeOf(error) }
      report.modeAfterArgument = await readMode()
    }
  }
  if (job.plan !== undefined) {
    if (agent === undefined) report.plan = 'absent'
    else {
      try { await agent.plan(job.plan); report.plan = 'accepted' } catch (error) { report.plan = codeOf(error) }
    }
  }
  if (job.readMode === true && agent !== undefined && typeof agent.mode === 'function') report.modeAfterPlan = await readMode()
  const handles = {}
  for (const call of job.calls || []) {
    try {
      handles[call.code] = handles[call.code] || await window.orivonIntegration.use(call.code)
      const handle = handles[call.code]
      if (handle === null || typeof handle[call.fn] !== 'function') { report.calls.push({ ok: false, code: 'absent' }); continue }
      report.calls.push({ ok: true, value: show(await handle[call.fn](...revive(call.args || []))) })
    } catch (error) {
      report.calls.push({ ok: false, code: codeOf(error) })
    }
  }
  return report
}
`

const PANEL_JS = `// The agent's panel: it says hello to the hidden page over the BroadcastChannel and shows what comes back.
const state = { acknowledged: false, echoes: [], local: null }
window.__panelState = () => state
state.local = localStorage.getItem('host-wrote')

const channel = new BroadcastChannel('agent-fixture')
channel.onmessage = (event) => {
  const data = event.data
  if (data === null || typeof data !== 'object') return
  if (data.type === 'hello-ack') {
    state.acknowledged = true
    document.getElementById('heard').textContent = 'The agent answered.'
  }
  if (data.type === 'echo') {
    state.echoes.push(data.text)
    document.getElementById('answer').textContent = String(data.text)
  }
}
channel.postMessage({ type: 'hello' })
document.getElementById('ask').addEventListener('click', () => { channel.postMessage({ type: 'ask', text: document.getElementById('field').value }) })
window.askHost = (text) => { channel.postMessage({ type: 'ask', text }) }

// Save as a folder: the files are the ones the spec left in \`window.files\`, and the answer is shown as text.
window.files = []
document.getElementById('save').addEventListener('click', () => {
  const saved = document.getElementById('saved')
  saved.textContent = ''
  window.orivonAgentPanel.saveFolder(window.files).then((result) => { saved.textContent = JSON.stringify(result) }, (error) => { saved.textContent = String(error) })
})
`

/**
 * @param {{ version?: string, appId?: string, agentId?: string, agentName?: string, panel?: string | null, acting?: boolean, optionalKeep?: boolean, walletAndWeb?: boolean }} [options] `panel: null` leaves the declaration without one; `acting` adds `window.act` to the hidden page and the code `IPFS_0_1` to what the agent uses; `optionalKeep` adds `IPFS_0_1` as a use the person may switch off, so the install question has a group that reads and one that writes to start on or off `walletAndWeb` adds the wallet and the page reader, each a use it can do without.
 * @returns {Record<string, string>} path -> content
 */
export function agentSiteFiles (options = {}) {
  const { version = '1.0.0', appId = 'agent.site.example', agentId = 'helper', agentName = 'Helper agent', panel = 'panel.html', acting = false, optionalKeep = false, walletAndWeb = false } = options
  const { '.well-known/orivon.json': _probeManifest, ...probe } = sealProbeFiles()
  const files = { ...probe, 'index.html': HOST_PAGE, 'host.js': acting ? `${HOST_JS}${ACT_JS}` : HOST_JS, 'panel.html': PANEL_PAGE, 'panel.js': PANEL_JS, 'panel.css': PANEL_CSS }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: `${agentName} site`,
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{
        type: 'ai-agent',
        id: agentId,
        name: agentName,
        entry: 'index.html',
        ...(panel === null ? {} : { panel }),
        uses: [{ code: 'WEB3_SCORE_0_1', why: 'Reads how a site is rated.' }, ...(acting ? [{ code: 'IPFS_0_1', why: 'Keeps the notes it writes.' }] : optionalKeep ? [{ code: 'IPFS_0_1', why: 'Keeps the notes it writes.', optional: true }] : []), ...(walletAndWeb ? [{ code: 'ETH_0_1', why: 'Pays what you ask it to.', optional: true }, { code: 'WEB_FETCH_0_1', why: 'Reads the pages you name.', optional: true }] : [])]
      }]
    })
  }
}
