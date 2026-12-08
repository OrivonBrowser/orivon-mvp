// The package's own page, joined to its document: it shows the servers the person chose for each chain and the words of the carry, and saves a choice in the storage the hidden page shares, which
// the hidden page reads at its next client's start. The page has no preload and no more than the integration has; only the storage is its own. A whole address is shown only in the
// person's own text field, and the carry's note holds masked ones.
import { displayEndpoint } from '../../../protocols/servers/endpoint-mask.js'
import { HELD_KEY, readHeld } from './held.js'
import { carryLines, submitted } from './settings-model.js'
import { linesOf } from './server-checks.js'
import { SERVER_CHAINS, readCarryNote, readSettings, saveSettings } from './servers.js'
import type { ServerChain } from './servers.js'

const found = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const choices = (chain: ServerChain): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>(`input[name="${chain}-choice"]`)]

function show (chain: ServerChain): void {
  const settings = readSettings(window.localStorage, chain)
  for (const input of choices(chain)) input.checked = input.value === settings.choice
  found<HTMLTextAreaElement>(`${chain}-rpcs`).value = settings.rpcs
  found<HTMLInputElement>(`${chain}-beacon`).value = settings.beacon
  found(`${chain}-own`).hidden = settings.choice !== 'custom'
  // A saved address is named as the logs and reports name it: its key stays out of anything but the person's own field.
  found(`${chain}-saved`).textContent = settings.choice === 'custom' ? `Asking: ${[...linesOf(settings.rpcs), ...(settings.beacon === '' ? [] : [settings.beacon])].map(displayEndpoint).join(', ')}` : ''
}

function showCarry (): void {
  const notes = found('carry')
  notes.replaceChildren(...carryLines(readCarryNote(window.localStorage), readSettings(window.localStorage), readSettings(window.localStorage, 'gnosis'), readHeld(window.localStorage)).map((words) => Object.assign(document.createElement('p'), { textContent: words })))
}

for (const chain of SERVER_CHAINS) {
  for (const input of choices(chain)) input.addEventListener('change', () => { found(`${chain}-own`).hidden = choices(chain).find((each) => each.checked)?.value !== 'custom' })

  found(`${chain}-servers`).addEventListener('submit', (event) => {
    event.preventDefault()
    const picked = choices(chain).find((input) => input.checked)
    const result = submitted({ choice: picked?.value === 'custom' ? 'custom' : 'orivon', rpcs: found<HTMLTextAreaElement>(`${chain}-rpcs`).value, beacon: found<HTMLInputElement>(`${chain}-beacon`).value }, readHeld(window.localStorage).has(chain))
    found(`${chain}-problem`).textContent = result.ok ? '' : result.problem
    if (!result.ok) return
    try {
      saveSettings(window.localStorage, result.settings, chain)
    } catch {
      found(`${chain}-problem`).textContent = 'The servers could not be saved.'
      return
    }
    show(chain)
    showCarry()
  })

  show(chain)
}
// The hidden page says which choices are held when it has asked the browser, which may be after this page is drawn, and takes the choice of a held chain away: both are shown as they arrive, and a form
// the person is filling in is left alone unless its chain is held.
window.addEventListener('storage', (event) => {
  if (event.key !== HELD_KEY && event.key !== null) return
  for (const chain of readHeld(window.localStorage)) show(chain)
  showCarry()
})
showCarry()
