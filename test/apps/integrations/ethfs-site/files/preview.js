// The document a file is previewed in. It is drawn in an iframe with `sandbox=""` (an opaque origin, no script, no form, no popup)
// and, inside the document itself, a policy that admits nothing but data: and inline style. A policy does not govern where a frame
// goes (a meta refresh, an anchor, a preconnect), so no document here contains markup the file supplies: text and a page's source
// are escaped, a picture and a font are data: addresses. Pure: it builds text.

/** The most characters of a text shown; the rest is a download. */
export const TEXT_LIMIT = 64 * 1024
/** The most bytes of a file previewed at all. */
export const PREVIEW_LIMIT = 2 * 1024 * 1024

const POLICY = "default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'"
const HTML_NOTE = 'Shown as its source, not drawn: a page can send a visitor elsewhere. It runs when it is opened as an eth:// address.'
const META = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`
const STYLE = '<style>html{color-scheme:light dark}body{margin:0;padding:12px;font:14px/1.5 system-ui,sans-serif}pre{margin:0;white-space:pre-wrap;word-break:break-word;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace}img{max-width:100%;height:auto;display:block;margin:0 auto}.s{font-size:28px;line-height:1.3;margin:0 0 12px}.n{font-size:13px;opacity:.7;margin:0 0 6px}</style>'

/** @param {string} text */
export function escapeHtml (text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** @param {Uint8Array} bytes */
function base64Of (bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/**
 * @param {Uint8Array} bytes
 * @param {string} mime
 * @param {import('./detect.js').Kind} kind
 * @returns {{ srcdoc: string, note: string } | null}  null when the kind has no preview
 */
export function previewDocument (bytes, mime, kind) {
  if (bytes.length > PREVIEW_LIMIT && kind !== 'text' && kind !== 'html') return null
  switch (kind) {
    case 'text':
    case 'html':
    case 'manifest': {
      const cut = bytes.length > TEXT_LIMIT
      const text = new TextDecoder('utf-8').decode(bytes.subarray(0, TEXT_LIMIT), { stream: cut })
      const notes = [kind === 'html' ? HTML_NOTE : '', cut ? `The first ${TEXT_LIMIT / 1024} KB of the text are shown.` : '']
      return { srcdoc: `${META}${STYLE}<pre>${escapeHtml(text)}</pre>`, note: notes.filter((note) => note !== '').join(' ') }
    }
    case 'image':
    case 'svg':
      return { srcdoc: `${META}${STYLE}<img alt="" src="data:${mime};base64,${base64Of(bytes)}">`, note: kind === 'svg' ? 'Drawn as a picture: an SVG\'s scripts do not run.' : '' }
    case 'font': {
      const face = `@font-face{font-family:Preview;src:url(data:${mime};base64,${base64Of(bytes)})}`
      const specimen = '<p class="n">Aa Bb Cc 0123456789</p><p class="s" style="font-family:Preview">The quick brown fox jumps over the lazy dog</p><p class="s" style="font-family:Preview">{ } [ ] ( ) =&gt; === !== -&gt; &lt;= &gt;= ::</p>'
      return { srcdoc: `${META}${STYLE}<style>${face}</style>${specimen}`, note: '' }
    }
    default:
      return null
  }
}

/** The first bytes of a file as hexadecimal rows, for a file with no preview. @param {Uint8Array} bytes @param {number} [limit] */
export function hexDump (bytes, limit = 256) {
  const rows = []
  for (let at = 0; at < Math.min(bytes.length, limit); at += 16) {
    const row = bytes.subarray(at, Math.min(at + 16, bytes.length))
    const hex = Array.from(row, (byte) => byte.toString(16).padStart(2, '0')).join(' ')
    const text = Array.from(row, (byte) => (byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.')).join('')
    rows.push(`${at.toString(16).padStart(6, '0')}  ${hex.padEnd(47)}  ${text}`)
  }
  return rows.join('\n')
}
