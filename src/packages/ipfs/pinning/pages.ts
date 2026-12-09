// The one document of the pinning client's integration: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { PINNING_SCRIPT_PATH } from './declaration.js'

export const PINNING_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Pinning service</title>
<script src="${PINNING_SCRIPT_PATH}"></script>
`
