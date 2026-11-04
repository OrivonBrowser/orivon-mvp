// The Ledger Account's panel. In a confirmation it shows the three things a person does at the device, ticked off as the host hears the
// device answer, and the words for what went wrong; the host puts its state on a BroadcastChannel (the panel shares its session) and
// answers a probe. Opened with no request (the browser says so by giving the panel no operation), it is the page that adds accounts.
import { describeWord } from './ledger-eth.js'
import { requestLedger } from './ledger-hid.js'
import { runSetup } from './panel-setup.js'

const CHANNEL = 'ledger-account'
const PROBE_EVERY_MS = 2000
const channel = new BroadcastChannel(CHANNEL)
const steps = [...document.querySelectorAll('#steps li')]
const problem = document.getElementById('problem')
const connect = document.getElementById('connect')
let askedHeight = 0

/** True only when the browser answered that this panel was opened with no operation to sign. */
async function openedForSetup () {
  try {
    return (await window.orivonPanel?.context()) === null
  } catch {
    return false
  }
}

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

async function start () {
  if (await openedForSetup()) {
    document.getElementById('signing').hidden = true
    const setup = document.getElementById('setup')
    setup.hidden = false
    runSetup(setup)
    return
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
}

void start()
