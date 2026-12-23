// The sites the agent can start from: a folder of files, written into the workspace by the `new_site` tool. Each one names its entry in the `site.json` it carries,
// and that is the only thing the build reads to know what to bundle.
import type { SiteFile } from './protocol.js'

export const TEMPLATE_IDS = ['static', 'app'] as const
export type TemplateId = typeof TEMPLATE_IDS[number]

export interface Template {
  readonly id: TemplateId
  readonly title: string
  /** Why the template is offered, and what to use it for. */
  readonly why: string
  /** Relative to the folder it is written into. */
  readonly files: readonly SiteFile[]
}

const PAGE = (script: string, body: string): string => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My site</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
${body}${script}</body>
</html>
`

const STYLE = `:root { color-scheme: light dark; }
body { margin: 0 auto; max-width: 40rem; padding: 2rem 1rem; font: 1rem/1.5 system-ui, sans-serif; }
h1 { font-size: 1.75rem; }
button { font: inherit; padding: 0.4rem 0.9rem; }
`

const STATIC: Template = {
  id: 'static',
  title: 'A static page',
  why: 'Pages of HTML and CSS written by hand, with nothing to bundle: the build copies the files as they stand.',
  files: [
    { path: 'site.json', text: '{}\n' },
    { path: 'index.html', text: PAGE('', '  <h1>My site</h1>\n  <p>Write what you want to say here.</p>\n') },
    { path: 'style.css', text: STYLE }
  ]
}

const APP: Template = {
  id: 'app',
  title: 'A client-side app',
  why: 'A page that runs code in the browser, written as components with preact (a package of the set) and bundled into one script.',
  files: [
    { path: 'site.json', text: '{\n  "entry": "src/main.jsx"\n}\n' },
    { path: 'index.html', text: PAGE('  <script type="module" src="main.js"></script>\n', '  <div id="app"></div>\n') },
    { path: 'style.css', text: STYLE },
    {
      path: 'src/main.jsx',
      text: `import { h, render, Component } from 'preact'

class Counter extends Component {
  state = { count: 0 }

  render () {
    return (
      <main>
        <h1>My site</h1>
        <p>You pressed the button {this.state.count} times.</p>
        <button onClick={() => this.setState({ count: this.state.count + 1 })}>Press</button>
      </main>
    )
  }
}

render(<Counter />, document.getElementById('app'))
`
    }
  ]
}

export const TEMPLATES: readonly Template[] = [STATIC, APP]

export const templateOf = (id: string): Template | undefined => TEMPLATES.find((each) => each.id === id)
