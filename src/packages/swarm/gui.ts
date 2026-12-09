// The package's own page, as a document of its bundle: the manifest names it (`package.gui`) so the package has a page to open, and the build's own module draws the sections the person uses
// (the node's storage and the node of their own) while they still run in the browser's main process. The document holds what the package says of itself and no script.
import { SWARM_APP_NAME, SWARM_SUMMARY } from './integration/declaration.js'

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const SWARM_GUI_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${escaped(SWARM_APP_NAME)}</title>
<main>
<h1>${escaped(SWARM_APP_NAME)}</h1>
<p>${escaped(SWARM_SUMMARY)}</p>
</main>
`
