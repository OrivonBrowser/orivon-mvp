// The files of a site that offers a dashboard: a new-tab page that asks the browser for the list of what is installed and writes what
// it found, and what it was given, into the page. The spec decides the name the dashboard is offered under.

const AWAY = 'https://awaysite.eth/index.html'

const PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Fixture dashboard</title>
<body>
<h1 id="title">Fixture dashboard</h1>
<pre id="out"></pre>
<a id="away" href="${AWAY}">Another site</a>
<script src="home.js"></script>
</body>`

// Reads what the page was given and asks for the list; written into #out as JSON, with body[data-done] set once it has an answer.
const SCRIPT = `const facts = { orivon: typeof window.orivon, newTab: typeof window.orivonNewTab }
async function run () {
  try {
    const [handle] = await window.orivon.use(['INTEGRATION_LIST_0_1'])
    facts.list = handle === null || handle === undefined ? 'no-handle' : await handle.list()
  } catch (error) {
    facts.error = error && error.code ? error.code : String(error)
  }
  document.getElementById('out').textContent = JSON.stringify(facts)
  document.body.dataset.done = '1'
}
run()
`

/** The address the page's link leads to: another site, which a tab in the dashboard's sealed session must be able to reach. */
export const AWAY_ADDRESS = AWAY

/** The site the link leads to: one plain page. */
export function awaySiteFiles () {
  return { 'index.html': '<!doctype html><meta charset="utf-8"><title>Away site</title><body>Away site</body>' }
}

/**
 * @param {{ version?: string, name?: string }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function dashboardSiteFiles (options = {}) {
  const { version = '1.0.0', name = 'Fixture dashboard' } = options
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>Dashboard site</title><body>Dashboard site ${version}</body>`,
    'home.html': PAGE,
    'home.js': SCRIPT,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'dashboard.site.example',
      name: 'Dashboard site',
      version,
      entry: 'index.html',
      assets: ['home.html', 'home.js'],
      capabilities: {},
      integrations: [{ type: 'dashboard', id: 'home', name, entry: 'home.html' }]
    })
  }
}
