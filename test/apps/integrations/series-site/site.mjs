// The files of a site that sends a series of Ethereum transactions through ETH_0_1 alone, as the routes of a loopback server: a page with a box for the
// series, a button that sends it, and buttons that read and stop it by the id the page kept. The browser answers the whole group, so the site declares nothing.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

const TYPES = Object.freeze({ html: 'text/html; charset=utf-8', js: 'text/javascript' })

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** The routes of a loopback server (`startAppServer`) that serves the site: `/` is the page, every other file at its own path. */
export function seriesRoutes () {
  const routes = {}
  for (const path of walk(ROOT)) {
    const name = relative(ROOT, path).split('\\').join('/')
    const route = { type: TYPES[name.replace(/^.*\./, '')] ?? 'application/octet-stream', body: readFileSync(path, 'utf8') }
    routes[`/${name}`] = route
    if (name === 'index.html') routes['/'] = route
  }
  return routes
}
