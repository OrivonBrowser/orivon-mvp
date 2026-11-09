// The files of a site that offers search engines, each with an icon of its own kind: a picture the browser may draw, a picture with a
// script in it, a copy of one of the browser's own marks, a plain name that is the name of one of the browser's built-ins, a changed copy
// of a mark beside a name that only looks like a built-in's, a built-in's name with a trade mark sign or a second word joined to it, and a
// picture that nests its own shapes into billions.
import { crc32, deflateSync } from 'node:zlib'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * @param {string} type
 * @param {Buffer} data
 */
function chunk (type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, tail])
}

/**
 * A solid-colour PNG a browser decodes.
 * @param {number} side
 * @param {readonly [number, number, number]} colour
 * @returns {Uint8Array}
 */
export function pngOf (side, colour) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side, 0)
  header.writeUInt32BE(side, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: side }, () => colour).flat())])
  const rows = Buffer.concat(Array.from({ length: side }, () => row))
  return new Uint8Array(Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]))
}

/** An SVG that draws a square and runs a script when it is loaded as a document. */
export const SCRIPTED_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><script>document.title = "ran"</script><rect width="16" height="16" fill="#c33"/></svg>'

/** An SVG of ten groups that each hold ten `<use>` of the one before: about ten billion shapes in under two KiB. */
export const FAN_OUT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><defs><g id="g0"><rect width="1" height="1"/></g>${
  Array.from({ length: 10 }, (_, level) => `<g id="g${level + 1}">${`<use href="#g${level}"/>`.repeat(10)}</g>`).join('')
}</defs><use href="#g10"/></svg>`

/** The ids of the integrations the site declares, with the name each is declared under. `lookalike` spells its name with a Cyrillic \u0435; `marked` ends in a trade mark sign and `joined` has no space between its two words. */
export const ICON_SITE_NAMES = {
  good: 'Pictured engine',
  scripted: 'Scripted engine',
  copied: 'Copied mark engine',
  named: 'Helios',
  plain: 'Plain engine',
  lookalike: 'H\u0435lios',
  fanout: 'Nested engine',
  marked: 'Ledger\u2122',
  joined: 'LedgerConnect'
}

/**
 * @param {{ version?: string, builtInMark: string }} options `builtInMark`: the text of one of the browser's bundled SVG marks, which the spec reads and hands in
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function iconSiteFiles (options) {
  const { version = '1.0.0', builtInMark } = options
  /** @param {keyof typeof ICON_SITE_NAMES} id @param {string} [icon] */
  const search = (id, icon) => ({ type: 'search', id, name: ICON_SITE_NAMES[id], url: `https://${id}.search.example/?q=%s`, ...(icon === undefined ? {} : { icon }) })
  const icons = {
    'icons/good.png': pngOf(32, [30, 120, 220]),
    'icons/scripted.svg': SCRIPTED_SVG,
    'icons/copied.svg': builtInMark,
    'icons/lookalike.svg': `${builtInMark}<!-- one more comment than the mark -->`,
    'icons/fanout.svg': FAN_OUT_SVG
  }
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>Icon site</title><body>Icon site ${version}</body>`,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'icon.site.example',
      name: 'Icon site',
      version,
      entry: 'index.html',
      assets: Object.keys(icons),
      capabilities: {},
      integrations: [search('good', 'icons/good.png'), search('scripted', 'icons/scripted.svg'), search('copied', 'icons/copied.svg'), search('named', 'icons/good.png'), search('plain'), search('lookalike', 'icons/lookalike.svg'), search('fanout', 'icons/fanout.svg'), search('marked', 'icons/good.png'), search('joined', 'icons/good.png')]
    }),
    ...icons
  }
}
