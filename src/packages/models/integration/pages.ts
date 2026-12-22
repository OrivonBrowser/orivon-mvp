// The documents of the package's site: the hidden page that answers, and the shell of the package's own page, whose script draws it. Each loads its script from the bundle and nothing else.
import { MODELS_APP_NAME, MODELS_GUI_SCRIPT_PATH, MODELS_NAME, MODELS_SCRIPT_PATH } from './declaration.js'

export const MODELS_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${MODELS_NAME}</title>
<script src="${MODELS_SCRIPT_PATH}"></script>
`

export const MODELS_GUI_PAGE = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${MODELS_APP_NAME}</title>
<body>
<main id="root"></main>
<script src="${MODELS_GUI_SCRIPT_PATH}"></script>
`
