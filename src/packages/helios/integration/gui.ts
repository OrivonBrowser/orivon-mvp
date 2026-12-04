// The package's own page, joined to its document: it shows the servers the person chose and the words of the carry, and saves a choice in the storage the hidden page shares, which
// the hidden page reads at its next client's start. The page has no preload and no more than the integration has; only the storage is its own. A whole address is shown only in the
// person's own text field, and the carry's note holds masked ones.
import { displayEndpoint } from '../../../protocols/servers/endpoint-mask.js'
import { carryLines, submitted } from './settings-model.js'
import { linesOf } from './server-checks.js'
import { readCarryNote, readSettings, saveSettings } from './servers.js'

const found = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T
const choices = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>('input[name="choice"]')]

function show (): void {
  const settings = readSettings(window.localStorage)
  for (const input of choices()) input.checked = input.value === settings.choice
  found<HTMLTextAreaElement>('rpcs').value = settings.rpcs
  found<HTMLInputElement>('beacon').value = settings.beacon
  found('own').hidden = settings.choice !== 'custom'
  const notes = found('carry')
  notes.replaceChildren(...carryLines(readCarryNote(window.localStorage), settings).map((words) => Object.assign(document.createElement('p'), { textContent: words })))
  // A saved address is named as the logs and reports name it: its key stays out of anything but the person's own field.
  found('saved').textContent = settings.choice === 'custom' ? `Asking: ${[...linesOf(settings.rpcs), ...(settings.beacon === '' ? [] : [settings.beacon])].map(displayEndpoint).join(', ')}` : ''
}

for (const input of choices()) input.addEventListener('change', () => { found('own').hidden = choices().find((each) => each.checked)?.value !== 'custom' })

found('servers').addEventListener('submit', (event) => {
  event.preventDefault()
  const picked = choices().find((input) => input.checked)
  const result = submitted({ choice: picked?.value === 'custom' ? 'custom' : 'orivon', rpcs: found<HTMLTextAreaElement>('rpcs').value, beacon: found<HTMLInputElement>('beacon').value })
  found('problem').textContent = result.ok ? '' : result.problem
  if (!result.ok) return
  try {
    saveSettings(window.localStorage, result.settings)
  } catch {
    found('problem').textContent = 'The servers could not be saved.'
    return
  }
  show()
})

show()
