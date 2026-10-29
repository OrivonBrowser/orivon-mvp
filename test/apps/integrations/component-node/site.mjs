// The files of the calculator node's sites: a standard of kind network-node that defines CALC_NET_0_1@<site> with test vectors an
// install runs through the node's host, and a network node that provides it from the logic component of ../component-logic/ (its
// binaries are that fixture's, listed in its BUILD.md). The `good` site's vectors state what the component answers; the `bad` site
// states other answers for the same component, so an install turns it away. The standard is written here, and the hash each
// declaration states is worked out from the bytes, so none can drift from the files.
import { createHash } from 'node:crypto'
import { componentLogicFiles } from '../component-logic/site.mjs'

export const COMPONENT_NODE_SITE = 'component-node.eth'
export const COMPONENT_BAD_NODE_SITE = 'component-bad-node.eth'
export const COMPONENT_NODE_MODULE = 'logic/component-logic.wasm'
export const COMPONENT_NODE_STANDARD = 'standards/calc-net-0-1.json'

export const componentNodeCode = (site) => `CALC_NET_0_1@${site}`

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path -> bytes, the component's module and the jco output beside it */
function binaries () {
  return Object.fromEntries(Object.entries(componentLogicFiles()).filter(([path]) => path.startsWith('logic/')))
}

/**
 * The standard the site defines, as the bytes of its file.
 * @param {string} site
 * @param {boolean} wrong whether the vectors state answers the component does not give
 * @returns {Uint8Array}
 */
export function componentNodeStandard (site, wrong = false) {
  const { functions } = JSON.parse(new TextDecoder().decode(componentLogicFiles()['standards/calc-0-1.json']))
  return new TextEncoder().encode(JSON.stringify({
    format: 'orivon-standard/1',
    code: componentNodeCode(site),
    kind: 'network-node',
    title: 'Calculator node',
    waitWords: 'Working it out',
    description: 'Arithmetic on integers, done by a node that is a WebAssembly component. A fixture of Orivon\'s own tests: it answers nothing a person would ask.',
    groups: { compute: { words: 'Work out sums on this computer', risk: 1, section: 'read', learns: 'the numbers you pass in', privacy: 'nothing leaves this computer' } },
    functions: { add: functions.add, multiply: functions.multiply, divide: functions.divide },
    behaviour: {
      text: 'add and multiply answer the integer result; divide fails invalid for a zero divisor.',
      vectors: [
        { fn: 'add', args: [2, 40], expect: { kind: 'equals', value: wrong ? 43 : 42 } },
        { fn: 'multiply', args: [6, 7], expect: { kind: 'equals', value: wrong ? 43 : 42 } },
        { fn: 'divide', args: [1, 0], expect: { kind: 'error', code: 'invalid' } }
      ]
    }
  }, null, 2))
}

/**
 * The declarations of a site: its standard and the node that provides it.
 * @param {{ site?: string, wrong?: boolean }} [options]
 * @returns {object[]}
 */
export function componentNodeIntegrations ({ site = COMPONENT_NODE_SITE, wrong = false } = {}) {
  return [
    { type: 'standard', id: 'calc-net-standard', name: 'Calculator node standard', code: componentNodeCode(site), module: COMPONENT_NODE_STANDARD, hash: sha256(componentNodeStandard(site, wrong)) },
    { type: 'network-node', id: 'calc-net', name: 'Calculator node', codes: [componentNodeCode(site)], hosting: 'component', module: COMPONENT_NODE_MODULE, hash: sha256(binaries()[COMPONENT_NODE_MODULE]) }
  ]
}

/**
 * The site as a bundle: the component's files, the standard, an entry page, and the manifest that declares both integrations.
 * @param {{ site?: string, wrong?: boolean, version?: string, integrations?: object[] }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function componentNodeSiteFiles ({ site = COMPONENT_NODE_SITE, wrong = false, version = '1.0.0', integrations = componentNodeIntegrations({ site, wrong }) } = {}) {
  const files = { ...binaries(), [COMPONENT_NODE_STANDARD]: componentNodeStandard(site, wrong) }
  const entry = new TextEncoder().encode('<!doctype html><meta charset="utf-8"><title>Calculator node</title><p>A site that offers a network node packaged as a WebAssembly component.</p>')
  return {
    ...files,
    'index.html': entry,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: wrong ? 'component.bad.node.example' : 'component.node.example',
      name: 'Calculator node site',
      version,
      entry: 'index.html',
      assets: Object.keys(files),
      capabilities: {},
      standards: [componentNodeCode(site)],
      integrations
    })
  }
}
