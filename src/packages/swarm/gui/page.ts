// The package's own page, as a document of its bundle: the node's storage, the uploads under way and the node of the person's own, as rows in a card. The page's script (`gui.ts`) fills what the node's page
// tells it in and carries each action to it; the document holds no script of its own, no address and no token. The boxes start empty and off, until the node's page has answered.
import { GUI_IDS, ROW_IDS } from './ids.js'
import { GUI_STYLE } from './style.js'
import { SWARM_GUI_SCRIPT_PATH } from './paths.js'
import { CHECK_AGAIN, GUI_INTRO, GUI_TITLE, LIMIT_HELP, LIMIT_LABEL, OWN_ADDRESS_HINT, OWN_ADDRESS_LABEL, OWN_BUILTIN, OWN_CHECK, OWN_HELP, OWN_LABEL, OWN_LEAD, OWN_OWN, OWN_TOKEN_ARIA, OWN_TOKEN_LABEL, OWN_TOKEN_NONE, OWN_WHICH, STORAGE_HELP, STORAGE_LABEL, UPLOADS_HELP, UPLOADS_LABEL } from './words.js'

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const row = (id: string, label: string, help: string, control: string, hidden = false): string => `<div class="row" id="${id}"${hidden ? ' hidden' : ''}>
<div class="row-text"><div class="row-label">${escaped(label)}</div><p class="row-help">${escaped(help)}</p></div>
${control === '' ? '' : `<div class="row-control">${control}</div>`}
</div>`

const field = (id: string, label: string, input: string, hint: string, hintId?: string): string => `<div class="own-node-field"><label for="${id}">${escaped(label)}</label>${input}<span class="muted"${hintId === undefined ? '' : ` id="${hintId}"`}>${escaped(hint)}</span></div>`

const STORAGE = `<div class="storage-node-view">
<p class="muted storage-node" id="${GUI_IDS.nodeLine}"></p>
<div class="storage-actions"><button class="btn small" type="button" id="${GUI_IDS.refresh}" disabled>${escaped(CHECK_AGAIN)}</button></div>
<div id="${GUI_IDS.batches}"></div>
</div>`

/** The person's own node: the address and the token boxes (the token's shows dots, and is emptied by the script as soon as it is sent), the button that asks the node and keeps it, and which node publishes. */
const OWN_NODE = `<div class="own-node">
<p class="own-node-state" id="${GUI_IDS.own.state}" role="status"></p>
${field(GUI_IDS.own.address, OWN_ADDRESS_LABEL, `<input class="text" type="text" id="${GUI_IDS.own.address}" maxlength="512" autocomplete="off" spellcheck="false" disabled>`, OWN_ADDRESS_HINT)}
${field(GUI_IDS.own.token, OWN_TOKEN_LABEL, `<input class="text" type="password" id="${GUI_IDS.own.token}" aria-label="${escaped(OWN_TOKEN_ARIA)}" maxlength="1024" autocomplete="off" spellcheck="false" disabled>`, OWN_TOKEN_NONE, GUI_IDS.own.tokenHint)}
<div class="own-node-actions" id="${GUI_IDS.own.actions}"><button class="btn primary" type="button" id="${GUI_IDS.own.check}" disabled>${escaped(OWN_CHECK)}</button></div>
<p class="own-node-lead">${escaped(OWN_LEAD)}</p>
<div class="own-node-choice" role="group" aria-label="${escaped(OWN_WHICH)}">
<button class="btn primary" type="button" id="${GUI_IDS.own.builtin}" aria-pressed="true" disabled>${escaped(OWN_BUILTIN)}</button>
<button class="btn" type="button" id="${GUI_IDS.own.own}" aria-pressed="false" disabled>${escaped(OWN_OWN)}</button>
</div>
</div>`

export const SWARM_GUI_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${escaped(GUI_TITLE)}</title>
<style>${GUI_STYLE}</style>
<main>
<h1>${escaped(GUI_TITLE)}</h1>
<p class="intro">${escaped(GUI_INTRO)}</p>
<p class="problem" id="${GUI_IDS.status}" role="status"></p>
<div class="card">
${row(ROW_IDS.batches, STORAGE_LABEL, STORAGE_HELP, STORAGE)}
${row(ROW_IDS.uploads, UPLOADS_LABEL, UPLOADS_HELP, `<ul class="storage-uploads" id="${GUI_IDS.uploads}"></ul>`, true)}
${row(ROW_IDS.own, OWN_LABEL, OWN_HELP, OWN_NODE)}
${row(ROW_IDS.limit, LIMIT_LABEL, LIMIT_HELP, '')}
</div>
</main>
<script src="${SWARM_GUI_SCRIPT_PATH}"></script>
`
