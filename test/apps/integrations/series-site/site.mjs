// The files of a site that sends a series of Ethereum transactions through ETH_0_1 alone, as the routes of a loopback server: a page with a box for the
// series, a button that sends it, and buttons that read and stop it by the id the page kept. The browser answers the whole group, so the site declares nothing.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

const TYPES = Object.freeze({ html: 'text/html; charset=utf-8', js: 'text/javascript' })

/** The routes of a loopback server (`startAppServer`) that serves the site: `/` is the page, every other file at its own path. */
export function seriesRoutes () {
  const routes = {}
  for (const [name, body] of Object.entries(siteFiles(ROOT))) {
    const route = { type: TYPES[name.replace(/^.*\./, '')] ?? 'application/octet-stream', body }
    routes[`/${name}`] = route
    if (name === 'index.html') routes['/'] = route
  }
  return routes
}
