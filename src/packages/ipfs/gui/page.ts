// The package's own page, as a document of its bundle: the node's three settings as rows in a card, each with its control. The page's script (`gui.ts`) fills the controls in from what the node's page holds and
// carries each change to it; the document holds no script of its own.
import { GUI_IDS } from './ids.js'
import { GUI_STYLE } from './style.js'
import { IPFS_GUI_SCRIPT_PATH } from './paths.js'
import { ANNOUNCE_HELP, ANNOUNCE_LABEL, GUI_INTRO, GUI_TITLE, LOOKUP_HELP, LOOKUP_LABEL, RELAY_HELP, RELAY_LABEL } from './words.js'

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const row = (label: string, help: string, control: string): string => `<div class="row">
<div class="row-text"><div class="row-label">${escaped(label)}</div><p class="row-help">${escaped(help)}</p></div>
<div class="row-control">${control}</div>
</div>`

const switchOf = (id: string): string => `<label class="switch"><input type="checkbox" id="${id}" disabled><span class="track"></span></label>`

export const IPFS_GUI_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${escaped(GUI_TITLE)}</title>
<style>${GUI_STYLE}</style>
<main>
<h1>${escaped(GUI_TITLE)}</h1>
<p class="intro">${escaped(GUI_INTRO)}</p>
<p class="problem" id="${GUI_IDS.status}" role="status"></p>
<div class="card">
${row(LOOKUP_LABEL, LOOKUP_HELP, switchOf(GUI_IDS.lookup))}
${row(RELAY_LABEL, RELAY_HELP, `<div class="text-control"><input class="text" type="text" id="${GUI_IDS.relay}" maxlength="512" disabled><p class="problem" id="${GUI_IDS.relayProblem}" role="alert"></p></div>`)}
${row(ANNOUNCE_LABEL, ANNOUNCE_HELP, switchOf(GUI_IDS.announce))}
</div>
</main>
<script src="${IPFS_GUI_SCRIPT_PATH}"></script>
`
