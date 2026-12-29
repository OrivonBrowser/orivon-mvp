// The address bar is the state: #/ (Upload), #/uploads, #/explore[?g=<group>&q=<text>], #/open, and #/f/<target>[?as=stored]
// for one file, where <target> is a pointer, an eth:// address or a filename, percent-encoded. Pure, so the mapping needs no window.

/**
 * @typedef {{
 *   view: 'upload' | 'uploads' | 'explore' | 'open' | 'file',
 *   group: string | null, q: string, target: string | null, stored: boolean
 * }} Route
 */

/** @param {Partial<Route>} fields @returns {Route} */
function route (fields) {
  return { view: 'upload', group: null, q: '', target: null, stored: false, ...fields }
}

/** @param {string} text */
function decode (text) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * @param {string} hash  location.hash, with or without the leading #
 * @param {readonly string[]} groups  a group not in this list reads as none
 * @returns {Route}
 */
export function parseHash (hash, groups) {
  const text = hash.replace(/^#/, '')
  const at = text.indexOf('?')
  const path = at < 0 ? text : text.slice(0, at)
  const params = new URLSearchParams(at < 0 ? '' : text.slice(at + 1))
  const parts = path.split('/').filter(Boolean)
  switch (parts[0]) {
    case 'uploads': return route({ view: 'uploads' })
    case 'open': return route({ view: 'open' })
    case 'explore': {
      const group = params.get('g')
      return route({ view: 'explore', group: group !== null && groups.includes(group) ? group : null, q: params.get('q') ?? '' })
    }
    case 'f': {
      const target = parts.length > 1 ? decode(parts.slice(1).join('/')) : ''
      return target === '' ? route({ view: 'open' }) : route({ view: 'file', target, stored: params.get('as') === 'stored' })
    }
    default: return route({})
  }
}

/** @param {Route} value */
export function buildHash (value) {
  switch (value.view) {
    case 'uploads': return '#/uploads'
    case 'open': return '#/open'
    case 'explore': {
      const params = new URLSearchParams()
      if (value.group !== null) params.set('g', value.group)
      if (value.q !== '') params.set('q', value.q)
      const query = params.toString()
      return query === '' ? '#/explore' : `#/explore?${query}`
    }
    case 'file': return fileHash(value.target ?? '', value.stored)
    default: return '#/'
  }
}

/** @param {string} target  @param {boolean} [stored] */
export function fileHash (target, stored = false) {
  return `#/f/${encodeURIComponent(target)}${stored ? '?as=stored' : ''}`
}
