// The files of the calculator node's site: a standard of kind network-node that defines the code the logic component answers, with
// test vectors an install runs through the node's host, and a network node that provides it from the component of
// ../component-logic/ (its binaries are that fixture's, listed in its BUILD.md). The component answers one code, so the site is
// that fixture's. Its vectors state what the component answers, or with `wrong` other answers, which an install turns away. The
// standard is written here, and the hash each declaration states is worked out from the bytes, so none can drift from the files.
import { createHash } from 'node:crypto'
import { COMPONENT_LOGIC_CODE, COMPONENT_LOGIC_SITE, componentLogicFiles } from '../component-logic/site.mjs'

export const COMPONENT_NODE_SITE = COMPONENT_LOGIC_SITE
export const COMPONENT_NODE_CODE = COMPONENT_LOGIC_CODE
export const COMPONENT_NODE_MODULE = 'logic/component-logic.wasm'
export const COMPONENT_NODE_STANDARD = 'standards/calc-net-0-1.json'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path -> bytes, the component's module and the jco output beside it */
function binaries () {
  return Object.fromEntries(Object.entries(componentLogicFiles()).filter(([path]) => path.startsWith('logic/')))
}

/**
 * The standard the site defines, as the bytes of its file.
 * @param {boolean} wrong whether the vectors state answers the component does not give
 * @returns {Uint8Array}
 */
export function componentNodeStandard (wrong = false) {
  const { functions } = JSON.parse(new TextDecoder().decode(componentLogicFiles()['standards/calc-0-1.json']))
  return new TextEncoder().encode(JSON.stringify({
    format: 'orivon-standard/1',
    code: COMPONENT_NODE_CODE,
    kind: 'network-node',
    title: 'Calculator node',
    waitWords: 'your calculator node',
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
 * The declarations of the site: its standard and the node that provides it.
 * @param {{ wrong?: boolean }} [options]
 * @returns {object[]}
 */
export function componentNodeIntegrations ({ wrong = false } = {}) {
  return [
    { type: 'standard', id: 'calc-net-standard', name: 'Calculator node standard', code: COMPONENT_NODE_CODE, module: COMPONENT_NODE_STANDARD, hash: sha256(componentNodeStandard(wrong)) },
    { type: 'network-node', id: 'calc-net', name: 'Calculator node', codes: [COMPONENT_NODE_CODE], hosting: 'component', module: COMPONENT_NODE_MODULE, hash: sha256(binaries()[COMPONENT_NODE_MODULE]) }
  ]
}

/**
 * The site as a bundle: the component's files, the standard, an entry page, and the manifest that declares both integrations.
 * @param {{ wrong?: boolean, version?: string, integrations?: object[] }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function componentNodeSiteFiles ({ wrong = false, version = '1.0.0', integrations = componentNodeIntegrations({ wrong }) } = {}) {
  const files = { ...binaries(), [COMPONENT_NODE_STANDARD]: componentNodeStandard(wrong) }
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
      standards: [COMPONENT_NODE_CODE],
      integrations
    })
  }
}

/**
 * The site's files with the code it defines named for `host`: a standard may be defined only by the site whose name it ends in, and a folder loaded as an unpacked integration is
 * served at a name made from its path, so a spec learns the host once the folder is made and names the code for it.
 * @param {string} host
 * @param {{ wrong?: boolean }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function componentNodeFilesAt (host, { wrong = false } = {}) {
  const code = `CALC_0_1@${host}`
  const standard = JSON.parse(new TextDecoder().decode(componentNodeStandard(wrong)))
  standard.code = code
  const bytes = new TextEncoder().encode(JSON.stringify(standard, null, 2))
  const integrations = componentNodeIntegrations({ wrong }).map((declaration) => declaration.type === 'standard' ? { ...declaration, code, hash: sha256(bytes) } : { ...declaration, codes: [code] })
  const files = componentNodeSiteFiles({ wrong, integrations })
  const manifest = JSON.parse(files['.well-known/orivon.json'])
  return { ...files, [COMPONENT_NODE_STANDARD]: bytes, '.well-known/orivon.json': JSON.stringify({ ...manifest, standards: [code] }) }
}

/**
 * The same standard answered by a page of the site instead of the component, for a folder at `host`: a component is built for the one code of its own site, so it cannot answer the
 * code a folder defines for its own name, while a page names whatever code it is written for. The manifest is the standard and the network node, with no entry page of its own.
 * @param {string} host
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function calculatorPageFilesAt (host) {
  const code = `CALC_0_1@${host}`
  const standard = JSON.parse(new TextDecoder().decode(componentNodeStandard()))
  standard.code = code
  const standardBytes = new TextEncoder().encode(JSON.stringify(standard, null, 2))
  const files = {
    [COMPONENT_NODE_STANDARD]: standardBytes,
    'calc.html': '<!doctype html><meta charset="utf-8"><title>Calculator node</title><script src="/calc.js"></script>',
    'calc.js': `window.orivonIntegration.provide(${JSON.stringify(code)}, {
  add: (_context, left, right) => left + right,
  multiply: (_context, left, right) => left * right,
  divide: (_context, dividend, divisor) => {
    if (divisor === 0) throw Object.assign(new Error('the divisor is zero'), { code: 'invalid' })
    return dividend / divisor
  }
})`
  }
  const integrations = [
    { type: 'standard', id: 'calc-net-standard', name: 'Calculator node standard', code, module: COMPONENT_NODE_STANDARD, hash: sha256(standardBytes) },
    { type: 'network-node', id: 'calc-net', name: 'Calculator node', codes: [code], entry: 'calc.html' }
  ]
  const manifest = { orivonApiVersion: 0, id: 'calc.page.node.example', name: 'Calculator page node', version: '1.0.0', entry: 'calc.html', assets: Object.keys(files), capabilities: {}, standards: [code], integrations }
  return { ...files, '.well-known/orivon.json': JSON.stringify(manifest) }
}
