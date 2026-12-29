// The page of the record page integration: the form, and the script it loads from the site and nothing from anywhere else.
import { ENS_RECORDS_NAME, ENS_RECORDS_SCRIPT_PATH } from './declaration.js'

export const ENS_RECORDS_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${ENS_RECORDS_NAME}</title>
<h1>${ENS_RECORDS_NAME}</h1>
<p>Change where one of your .eth names points. The change is signed with your Ethereum account on a sheet you confirm, then sent through your Ethereum nodes. This page does it, never the resolver that reads names for every site.</p>
<form id="change">
<label for="name">Name</label>
<input id="name" type="text" spellcheck="false" autocomplete="off" placeholder="mysite.eth">
<label for="address">New address</label>
<input id="address" type="text" spellcheck="false" autocomplete="off" placeholder="ipfs://, ipns:// or bzz:// address">
<button type="submit">Change</button>
</form>
<p id="result" role="status"></p>
<script src="${ENS_RECORDS_SCRIPT_PATH}"></script>
`
