// Entry: reads the address bar, draws the view it names, and keeps the navigation and the environment line right.
// Orivon is reached only through orivon.js, so every view works, as far as it can, in a browser that is not Orivon.

import { GROUPS } from './catalog.js'
import { el, fill } from './dom.js'
import { createEthfs, inOrivon } from './orivon.js'
import { parseHash } from './router.js'
import { storageOf } from './uploads-record.js'
import { exploreView } from './views/explore-view.js'
import { fileView } from './views/file-view.js'
import { openView } from './views/open-view.js'
import { uploadView } from './views/upload-view.js'
import { uploadsView } from './views/uploads-view.js'

const main = /** @type {HTMLElement} */ (document.getElementById('main'))
const nav = /** @type {HTMLElement} */ (document.getElementById('nav'))
const env = /** @type {HTMLElement} */ (document.getElementById('env'))

const app = {
  ethfs: createEthfs(),
  inOrivon: inOrivon(),
  storage: storageOf(),
  /** @param {string} hash */
  navigate (hash) { location.hash = hash }
}

const LINKS = [
  { view: 'upload', href: '#/', text: 'Upload' },
  { view: 'uploads', href: '#/uploads', text: 'Your uploads' },
  { view: 'explore', href: '#/explore', text: 'Explore EthFS' },
  { view: 'open', href: '#/open', text: 'Open' }
]

/** @type {() => void} */
let leave = () => {}

function render () {
  leave()
  leave = () => {}
  const route = parseHash(location.hash, GROUPS.map((group) => group.id))
  const current = route.view === 'file' ? 'open' : route.view
  fill(nav, LINKS.map((link) => el('a', { href: link.href, 'aria-current': link.view === current ? 'page' : null, text: link.text })))
  switch (route.view) {
    case 'upload': leave = uploadView(main, app); break
    case 'uploads': leave = uploadsView(main, app); break
    case 'explore': exploreView(main, route, app); break
    case 'open': openView(main, app); break
    case 'file': fileView(main, route, app); break
  }
  window.scrollTo(0, 0)
  const title = { upload: 'Upload', uploads: 'Your uploads', explore: 'Explore EthFS', open: 'Open', file: 'File' }[route.view]
  document.title = `${title} - EthFS`
}

env.textContent = app.inOrivon ? 'Reading and storing through your Ethereum node' : 'Open in Orivon to read and store files'
env.dataset.state = app.inOrivon ? 'orivon' : 'plain'
window.addEventListener('hashchange', render)
render()
