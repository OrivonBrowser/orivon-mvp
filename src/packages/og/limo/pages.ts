// The document of the second resolver: a hidden page that loads its script from the package's files and nothing from anywhere else.
import { OG_LIMO_NAME, OG_LIMO_SCRIPT_PATH } from './declaration.js'

export const OG_LIMO_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${OG_LIMO_NAME}</title>
<script src="${OG_LIMO_SCRIPT_PATH}"></script>
`
