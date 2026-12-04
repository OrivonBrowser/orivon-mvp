// The files of the `.og` site that are not code: the hidden page, which loads its script from the site and nothing from anywhere else, and the icon its row shows.
import { OG_NAME, OG_SCRIPT_PATH } from './declaration.js'

export const OG_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${OG_NAME}</title>
<script src="${OG_SCRIPT_PATH}"></script>
`

export const OG_ICON_FILE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#d97706"/><circle cx="21" cy="32" r="11" fill="none" stroke="#fff" stroke-width="6"/><path d="M52 22h-9a9 9 0 0 0 0 20h9v-10h-8" fill="none" stroke="#fff" stroke-width="6" stroke-linejoin="round"/></svg>\n'
