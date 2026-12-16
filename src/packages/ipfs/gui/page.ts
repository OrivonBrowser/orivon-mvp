// The package's own page, as a document of its bundle: the node's three settings as rows in a card, each with its control. The page's script (`gui.ts`) fills the controls in from what the node's page holds and
// carries each change to it; the document holds no script of its own.
import { GUI_IDS, PINNING_IDS } from './ids.js'
import { GATEWAYS, NAME_SERVICES } from '../integration/declaration.js'
import { GUI_STYLE } from './style.js'
import { IPFS_GUI_SCRIPT_PATH } from './paths.js'
import { ANNOUNCE_HELP, ANNOUNCE_LABEL, GUI_INTRO, GUI_TITLE, LOOKUP_HELP, LOOKUP_LABEL, PINNING_CHECKING_BUTTON, PINNING_CONNECT, PINNING_FORGET, PINNING_FORGET_HELP, PINNING_GATEWAY_LABEL, PINNING_HELP, PINNING_INTRO, PINNING_TITLE, PINNING_TOKEN_LABEL, PINNING_URL_LABEL, RELAY_HELP, RELAY_LABEL, serversWords } from './words.js'

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const row = (label: string, help: string, control: string): string => `<div class="row">
<div class="row-text"><div class="row-label">${escaped(label)}</div><p class="row-help">${escaped(help)}</p></div>
<div class="row-control">${control}</div>
</div>`

/** A server by its host: the page names the servers the package asks, and no address that could be opened from it. */
const hostOf = (address: string): string => new URL(address).hostname

const switchOf = (id: string): string => `<label class="switch"><input type="checkbox" id="${id}" disabled><span class="track"></span></label>`

/** A labelled text box with the line that says what is wrong with it. The token's box shows dots, and is emptied by the script as soon as it is sent. */
const field = (label: string, input: string, problemId: string): string => `<label class="field"><span>${escaped(label)}</span>${input}<span class="problem" id="${problemId}" role="alert"></span></label>`

/** The placeholders and the examples of services hold addresses, so the script puts them in (`gui.ts`): the document names no address, and the servers line names hosts only. */
const textBox = (id: string, label: string, secret = false): string => `<input class="text" type="${secret ? 'password' : 'text'}" id="${id}" aria-label="${escaped(label)}" autocomplete="off" spellcheck="false" maxlength="${secret ? '4096' : '512'}" disabled>`

/** The pinning service: the form that names one, and once one is connected the host it is, how long the connection lasts and the button that forgets it. Both are drawn; the script shows the one that holds. */
const PINNING_CARD = `<h2>${escaped(PINNING_TITLE)}</h2>
<p class="intro">${escaped(PINNING_INTRO)}</p>
<p class="problem" id="${PINNING_IDS.status}" role="status"></p>
<div class="card">
${row(PINNING_TITLE, PINNING_HELP, `<div class="pinning">
<div class="pinning-form" id="${PINNING_IDS.form}" hidden>
${field(PINNING_URL_LABEL, textBox(PINNING_IDS.url, PINNING_URL_LABEL), PINNING_IDS.urlProblem)}
${field(PINNING_GATEWAY_LABEL, textBox(PINNING_IDS.gateway, PINNING_GATEWAY_LABEL), PINNING_IDS.gatewayProblem)}
${field(PINNING_TOKEN_LABEL, textBox(PINNING_IDS.token, PINNING_TOKEN_LABEL, true), PINNING_IDS.tokenProblem)}
<p class="problem" id="${PINNING_IDS.problem}" role="alert"></p>
<div class="actions"><button class="btn primary" type="button" id="${PINNING_IDS.connect}" data-ready="${escaped(PINNING_CONNECT)}" data-busy="${escaped(PINNING_CHECKING_BUTTON)}" disabled>${escaped(PINNING_CONNECT)}</button><span class="muted" id="${PINNING_IDS.progress}" role="status"></span></div>
</div>
<div class="pinning-connected" id="${PINNING_IDS.connected}" hidden>
<p class="pinning-host" id="${PINNING_IDS.host}"></p>
<p class="muted" id="${PINNING_IDS.gatewayLine}"></p>
<p class="muted" id="${PINNING_IDS.persistence}"></p>
<p class="muted">${escaped(PINNING_FORGET_HELP)}</p>
<button class="btn small" type="button" id="${PINNING_IDS.forget}">${escaped(PINNING_FORGET)}</button>
</div>
</div>`)}
<div class="row"><div class="row-text"><div class="row-label">Which service</div><p class="row-help" id="${PINNING_IDS.examples}"></p></div></div>
</div>`

export const IPFS_GUI_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${escaped(GUI_TITLE)}</title>
<style>${GUI_STYLE}</style>
<main>
<h1>${escaped(GUI_TITLE)}</h1>
<p class="intro">${escaped(GUI_INTRO)}</p>
<p class="muted" id="${GUI_IDS.servers}">${escaped(serversWords(GATEWAYS.map(hostOf), NAME_SERVICES.map(hostOf)))}</p>
<p class="problem" id="${GUI_IDS.status}" role="status"></p>
<div class="card">
${row(LOOKUP_LABEL, LOOKUP_HELP, switchOf(GUI_IDS.lookup))}
${row(RELAY_LABEL, RELAY_HELP, `<div class="text-control"><input class="text" type="text" id="${GUI_IDS.relay}" maxlength="512" disabled><p class="problem" id="${GUI_IDS.relayProblem}" role="alert"></p></div>`)}
${row(ANNOUNCE_LABEL, ANNOUNCE_HELP, switchOf(GUI_IDS.announce))}
</div>
${PINNING_CARD}
</main>
<script src="${IPFS_GUI_SCRIPT_PATH}"></script>
`
