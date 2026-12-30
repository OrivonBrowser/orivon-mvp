// The files of the resolver that are not code: the document of the hidden page, which loads its script from the package's files and nothing from anywhere else, and the
// icon its row shows, a mark of Orivon's own drawing.
import { UNSTOPPABLE_NAME, UNSTOPPABLE_SCRIPT_PATH } from './declaration.js'

export const UNSTOPPABLE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${UNSTOPPABLE_NAME}</title>
<script src="${UNSTOPPABLE_SCRIPT_PATH}"></script>
`

export const UNSTOPPABLE_ICON_FILE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0d3b8f"/><path d="M18 16v18a14 14 0 0 0 28 0V16" fill="none" stroke="#f2f6ff" stroke-width="7" stroke-linecap="round"/><path d="M14 50h36" fill="none" stroke="#4fd1ff" stroke-width="5" stroke-linecap="round"/></svg>' + '\n'
