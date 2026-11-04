// The files of a site that offers two widgets, and of a long page that places one of them where an element sits and moves it when
// the page scrolls: what a dashboard does with WIDGETS_0_1. The spec decides where the files are served from.

const widgetPage = (title) => `<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<body style="margin:0;background:#cde">
<h1>${title}</h1>
<script src="widget.js"></script>
</body>`

// Marks whether the widget's page holds the bridge any Web3site gets, and lets a spec make the page ask the person for a grant: the
// browser must refuse that question, as the widget is in no tab to be asked in.
const WIDGET_SCRIPT = `document.body.dataset.orivon = typeof window.orivon
window.askForGrant = async () => {
  try {
    await window.orivon.use(['BTC_NET_0_1'])
    return 'asked'
  } catch (error) {
    return error && error.code ? error.code : String(error)
  }
}
`

const LONG_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Long dashboard</title>
<body style="margin:0;height:3000px">
<h1>Long dashboard</h1>
<div id="slot" style="position:absolute;top:400px;left:40px;box-sizing:border-box;width:300px;height:200px;border:1px solid #999"></div>
<script src="long.js"></script>
</body>`

// Lists the widgets, places the first one in #slot, and reports the slot's place again on every scroll.
const LONG_SCRIPT = `async function run () {
  const [handle] = await window.orivon.use(['WIDGETS_0_1'])
  const widgets = await handle.list()
  const weather = widgets.find((widget) => widget.name === 'Weather')
  const slot = document.getElementById('slot')
  const first = slot.getBoundingClientRect()
  const placed = await handle.place(weather.id, first.left, first.top, first.width, first.height)
  document.body.dataset.placement = placed.placement
  addEventListener('scroll', () => {
    const now = slot.getBoundingClientRect()
    handle.move(placed.placement, now.left, now.top, now.width, now.height)
  })
  document.body.dataset.ready = '1'
}
run().catch((error) => { document.body.dataset.failed = error && error.code ? error.code : String(error) })
`

/**
 * The widgets the site offers: `weather` needs room, `clock` does not.
 * @type {Array<{ id: string, name: string, entry: string, minWidth?: number, minHeight?: number }>}
 */
export const WIDGETS = [
  { id: 'weather', name: 'Weather', entry: 'widgets/weather.html', minWidth: 120, minHeight: 80 },
  { id: 'clock', name: 'Clock', entry: 'widgets/clock.html' }
]

/**
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function widgetSiteFiles (options = {}) {
  const { version = '1.0.0' } = options
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>Widgets site</title><body>Widgets site ${version}</body>`,
    'widgets/weather.html': widgetPage('Weather'),
    'widgets/clock.html': widgetPage('Clock'),
    'widgets/elsewhere.html': widgetPage('Elsewhere'),
    'widgets/widget.js': WIDGET_SCRIPT,
    'long.html': LONG_PAGE,
    'long.js': LONG_SCRIPT,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'widgets.site.example',
      name: 'Widgets site',
      version,
      entry: 'index.html',
      assets: ['widgets/weather.html', 'widgets/clock.html', 'widgets/elsewhere.html', 'widgets/widget.js', 'long.html', 'long.js'],
      capabilities: {},
      widgets: WIDGETS
    })
  }
}
