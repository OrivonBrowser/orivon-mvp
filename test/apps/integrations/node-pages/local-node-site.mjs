// The files of a site that offers a network node that runs on this computer, and beside it a reader of "Load sites from" that reads through that node, for the specs of
// the Available networks popup: a card is drawn from the node's row whoever made the node, its switch moves the rows that read through it and no row that reads the network alone, and a
// failing node is noted by its row. The node (`local-node/`) holds nothing and listens on no port; its name, its icon and the one line of its package are what the card shows. The reader is the fixture
// protocol, which brings two rows of the record type `arw`: `LOCAL_ROW_THROUGH`, which asks the node's code, and `LOCAL_ROW_NETWORK`, which reads the network alone.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'
import { fixtureProtocolSiteFiles } from '../fixture-protocol/site.mjs'
import { pngOf } from '../icon-site/site.mjs'

const ROOT = fileURLToPath(new URL('./local-node/', import.meta.url))

export const LOCAL_NODE_APP_ID = 'fixture.localnode.example'
export const LOCAL_NODE_DECLARATION = 'node'
export const LOCAL_READER_DECLARATION = 'reader'
/** What the card of the node says: the name its row has, and the one line its package gives of it. The name holds none of the words the browser reserves for its own sources ("fixture" is one), or its icon would be left out. */
export const LOCAL_NODE_NAME = 'Pebble local node'
export const LOCAL_NODE_SUMMARY = 'A node on this computer that holds nothing, for the specs of the Available networks popup.'
/** The code the node answers, which no row of the browser's own packages asks for. */
export const LOCAL_NODE_CODE = 'BTC_NET_0_1_READONLY'
/** The record type of the reader's rows. */
export const LOCAL_ROW_RECORD = 'arw'
/** The ids of the two rows the reader brings (the part after the record type). */
export const LOCAL_ROW_THROUGH = 'node'
export const LOCAL_ROW_NETWORK = 'net'

/** The id of the entry of a row of the reader under the origin the site is installed from. */
export const localRowEntryId = (origin, rowId) => `${origin}#${LOCAL_READER_DECLARATION}@${LOCAL_ROW_RECORD}.${rowId}`
/** The id of the node's row: the card's id. */
export const localNodeEntryId = (origin) => `${origin}#${LOCAL_NODE_DECLARATION}`

/**
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path (no leading slash) -> content, with `.well-known/orivon.json`
 */
export function localNodeSiteFiles ({ version = '1.0.0' } = {}) {
  const protocol = fixtureProtocolSiteFiles({
    version,
    appId: LOCAL_NODE_APP_ID,
    protocolId: LOCAL_READER_DECLARATION,
    protocolName: 'Fixture local reader',
    scheme: 'fixlocal',
    loadRows: [
      { id: LOCAL_ROW_THROUGH, record: LOCAL_ROW_RECORD, place: 'early', mode: 'on', source: LOCAL_NODE_NAME, note: 'not checked: the fixture reader says which file it read' },
      { id: LOCAL_ROW_NETWORK, record: LOCAL_ROW_RECORD, place: 'late', mode: 'ask', source: 'Fixture servers', note: 'not checked: the fixture reader says which file it read', offer: 'Load from the fixture servers once', yes: 'you loaded this page through the fixture servers', networkOnly: true }
    ]
  })
  const { '.well-known/orivon.json': manifestText, ...served } = protocol
  const manifest = JSON.parse(manifestText)
  const files = { ...served, ...siteFiles(ROOT), 'icon.png': pngOf(32, [200, 90, 30]) }
  const [reader] = manifest.integrations
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      ...manifest,
      name: 'Fixture local node site',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      package: { summary: LOCAL_NODE_SUMMARY },
      integrations: [
        { type: 'network-node', id: LOCAL_NODE_DECLARATION, name: LOCAL_NODE_NAME, hosting: 'page', background: true, local: true, codes: [LOCAL_NODE_CODE], entry: 'node.html', icon: 'icon.png' },
        { ...reader, uses: [{ code: LOCAL_NODE_CODE, why: 'Reads through the fixture node.' }] }
      ]
    })
  }
}
