// The package's own page, joined to its document: it asks the hidden page for the connections over the channel of the origin and draws what it is told. It keeps nothing of its own.
import { MODELS_CHANNEL, createModelsClient } from './client.js'
import { ModelsPane } from './pane.js'
import { GUI_STYLE } from './style.js'

/** How long the page waits for the first state: the host answers from memory, so a longer wait means it is not running. */
const WAIT_MS = 2_500

document.head.append(Object.assign(document.createElement('style'), { textContent: GUI_STYLE }))

const client = createModelsClient({
  channel: new BroadcastChannel(MODELS_CHANNEL),
  waitMs: WAIT_MS,
  after: (run, ms) => { setTimeout(run, ms) },
  newId: () => crypto.randomUUID()
})

const pane = new ModelsPane(client)
document.getElementById('root')?.replaceChildren(pane.element)
void pane.start()
