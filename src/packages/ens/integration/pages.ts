// The files of the ENS site that are not code: the hidden page, which loads its script from the site and nothing from anywhere else, and the icon its row shows.
import { ENS_NAME, ENS_SCRIPT_PATH } from './declaration.js'

export const ENS_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${ENS_NAME}</title>
<script src="${ENS_SCRIPT_PATH}"></script>
`

export const ENS_ICON_FILE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#5298ff"/><path d="M32 10 18 33l14 8 14-8z" fill="#fff"/><path d="M18 38l14 8 14-8-14 16z" fill="#fff" opacity=".7"/></svg>' + '\n'
