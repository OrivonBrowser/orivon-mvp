// The page a load gets when it asks for an address of a scheme a site serves for its own pages and no such page asked: the scheme opens only from
// the site, and the one way on is adding the site's integration to the browser. The link is a fragment of this very page, which the shell reads
// (the person's press, in a tab on a host of the scheme) and answers with the ordinary install question; nothing on the page runs.

import { ERROR_PAGE_CSP, escapeHtml } from './error-pages.js'

/** The fragment of the page's own address its Add to browser link goes to, and the shell reads. */
export const ADD_TO_BROWSER_FRAGMENT = 'orivon-add-to-browser'

export function renderOpensOnlyFrom (scheme: string, site: string, shown: string): { status: number, html: string } {
  const title = `${scheme}:// opens only from ${site}`
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${escapeHtml(title)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem}code{word-break:break-all}.detail{opacity:.7;font-size:13px}.retry{display:inline-block;padding:.4rem 1rem;border:1px solid currentColor;border-radius:6px;color:inherit;text-decoration:none}</style></head>
<body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(`${site} brings an integration that serves ${scheme}:// addresses, for the pages it opens, for as long as it is open. It is not in your browser, so this address does not open from here.`)}</p><p><code>${escapeHtml(shown)}</code></p><p><a class="retry" id="add-to-browser" href="#${ADD_TO_BROWSER_FRAGMENT}">Add to browser</a></p><p class="detail">Adding it asks you first, and then ${escapeHtml(`${scheme}://`)} addresses open from any tab until you remove it in Settings, under Integrations, Protocols.</p></body></html>
`
  return { status: 403, html }
}
