// The script of the package's own page: asks the hidden page what it shows over the channel of the origin, draws the answers, and sends the
// level the person picks.
import { GUI_CHANGED, GUI_CHANNEL, answerOf } from '../gui-channel.js'
import type { NymView } from '../gui-channel.js'
import type { NymPrivacy } from '../settings.js'
import { IDS } from './ids.js'
import { NOT_RUNNING, openWords, statusWords } from './words.js'

/** The hidden page answers from memory, so a longer wait means it is not running. */
const WAIT_MS = 5_000

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const levels: ReadonlyArray<readonly [NymPrivacy, HTMLButtonElement]> = [['balanced', byId<HTMLButtonElement>(IDS.balanced)], ['strongest', byId<HTMLButtonElement>(IDS.strongest)]]

const channel = new BroadcastChannel(GUI_CHANNEL)
let asked = 0
let answered = false

function draw (view: NymView): void {
  answered = true
  byId(IDS.problem).textContent = ''
  byId(IDS.status).textContent = statusWords(view)
  byId(IDS.reason).textContent = view.reason ?? ''
  byId(IDS.open).textContent = openWords(view)
  for (const [level, button] of levels) {
    button.disabled = false
    button.setAttribute('aria-pressed', String(view.privacy === level))
  }
}

channel.addEventListener('message', (event) => {
  const answer = answerOf(event.data)
  if (answer !== undefined && (answer.id === GUI_CHANGED || answer.id.startsWith('ask-'))) draw(answer.view)
})

const ask = (message: { readonly type: 'view' } | { readonly type: 'privacy', readonly value: NymPrivacy }): void => {
  channel.postMessage({ ...message, id: `ask-${String(++asked)}` })
}

for (const [level, button] of levels) button.addEventListener('click', () => { ask({ type: 'privacy', value: level }) })
ask({ type: 'view' })
// The hidden page may still be starting when this one opens.
const again = setInterval(() => { if (answered) clearInterval(again); else ask({ type: 'view' }) }, 500)
setTimeout(() => { clearInterval(again); if (!answered) byId(IDS.problem).textContent = NOT_RUNNING }, WAIT_MS)
