// The documents of the package: the hidden page that runs the program, and the package's own page. Each loads its script from the package's files and nothing else.
import { CLAUDE_CODE_APP_NAME, CLAUDE_CODE_GUI_SCRIPT_PATH, CLAUDE_CODE_SCRIPT_PATH } from './declaration.js'

export const CLAUDE_CODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${CLAUDE_CODE_APP_NAME}</title>
<script src="${CLAUDE_CODE_SCRIPT_PATH}"></script>
`

export const CLAUDE_CODE_GUI_PAGE = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${CLAUDE_CODE_APP_NAME}</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0 auto; max-width: 36rem; padding: 24px 16px; line-height: 1.5; }
  label { display: block; margin: 12px 0 4px; }
  select, button { font: inherit; padding: 4px 8px; }
  .row { margin-top: 16px; }
</style>
<h1>${CLAUDE_CODE_APP_NAME}</h1>
<p>AI calls are answered by the Claude Code on this computer and paid by your Claude plan. What is asked, and what an AI agent has read for it, is sent to Anthropic.</p>
<p>Claude Code connects by itself, never through your tunnel, so a site you tunnel gets no answer from it. Opening this page starts it to check your sign-in.</p>
<p id="status" role="status">Checking</p>
<button id="check" type="button">Check again</button>
<div class="row"><label for="model">Model</label><select id="model"></select></div>
<div class="row"><label for="effort">Effort</label><select id="effort"></select></div>
<div class="row"><label><input type="checkbox" id="paid"> Let a call that costs money answer when your plan cannot</label></div>
<script src="${CLAUDE_CODE_GUI_SCRIPT_PATH}"></script>
`
