// The package's own page: what the tunnels are doing, how many are open, and the level of privacy. The page's script (`gui.ts`) fills what
// the hidden page tells it in; the document holds no script of its own. The buttons start off, until the hidden page has answered.
import { GUI_SCRIPT_PATH } from '../paths.js'
import { IDS } from './ids.js'
import { GUI_STYLE } from './style.js'
import { BALANCED, INTRO, OPEN_HELP, OPEN_LABEL, PRIVACY_HELP, PRIVACY_LABEL, STATUS_HELP, STATUS_LABEL, STRONGEST, TITLE } from './words.js'

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const row = (label: string, help: string, control: string): string => `<div class="row">
<div><div class="row-label">${escaped(label)}</div><p class="row-help">${escaped(help)}</p></div>
${control}
</div>`

export const NYM_GUI_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${escaped(TITLE)}</title>
<style>${GUI_STYLE}</style>
<main>
<h1>${escaped(TITLE)}</h1>
<p class="intro">${escaped(INTRO)}</p>
<p class="problem" id="${IDS.problem}" role="status"></p>
<div class="card">
${row(STATUS_LABEL, STATUS_HELP, `<p class="value" id="${IDS.status}" role="status"></p><p class="reason" id="${IDS.reason}"></p>`)}
${row(OPEN_LABEL, OPEN_HELP, `<p class="value" id="${IDS.open}"></p>`)}
${row(PRIVACY_LABEL, PRIVACY_HELP, `<div class="choice" role="group" aria-label="${escaped(PRIVACY_LABEL)}"><button class="btn" type="button" id="${IDS.balanced}" aria-pressed="false" disabled>${escaped(BALANCED)}</button><button class="btn" type="button" id="${IDS.strongest}" aria-pressed="false" disabled>${escaped(STRONGEST)}</button></div>`)}
</div>
</main>
<script src="${GUI_SCRIPT_PATH}"></script>
`
