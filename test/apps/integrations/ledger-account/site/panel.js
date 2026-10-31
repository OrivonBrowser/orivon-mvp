// The Ledger Account's panel: the three things a person does at the device, ticked off as the host hears the device answer, and the
// words for what went wrong. The host puts its state on a BroadcastChannel (the panel shares its session) and answers a probe.
import { describeWord } from './ledger-eth.js'
import { requestLedger } from './ledger-hid.js'

const CHANNEL = 'ledger-account'
const PROBE_EVERY_MS = 2000
const channel = new BroadcastChannel(CHANNEL)
const steps = [...document.querySelectorAll('#steps li')]
const problem = document.getElementById('problem')
const connect = document.getElementById('connect')
let askedHeight = 0

/** A step before the current one is done; the current one is the one the person is on, red when the host reports a problem; the later ones wait. Step 3 is the current one only while a signature waits. */
function show ({ step, word, signing }) {
  for (const item of steps) {
    const at = Number(item.dataset.step)
    const current = at === step && (signing || word !== null || step < 3)
    item.className = at < step ? 'done' : current ? (word === null ? 'active' : 'stuck') : 'todo'
  }
  problem.textContent = word === null ? '' : describeWord(word)
  connect.hidden = word !== 'no-device'
  const height = document.documentElement.scrollHeight
  if (height !== askedHeight) {
    askedHeight = height
    void window.orivonPanel?.setHeight(height).catch(() => {})
  }
}

channel.onmessage = (event) => { if (event.data?.type === 'state') show(event.data) }
connect.addEventListener('click', async () => {
  try {
    await requestLedger(navigator.hid)
  } catch { /* declined or refused: the probe below says what is wrong */ }
  channel.postMessage({ type: 'probe' })
})

const probe = () => { channel.postMessage({ type: 'probe' }) }
probe()
const timer = setInterval(probe, PROBE_EVERY_MS)
window.orivonPanel?.onClose(() => { clearInterval(timer) })
