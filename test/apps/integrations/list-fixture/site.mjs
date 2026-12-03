// The files of a site that offers one Address list, `Test addresses`, that describes itself as the change addresses of the first Ethereum
// account (`files/list.js`), and its declaration. `behaviour` is how the list starts (see `window.listDefaults`): the template it names.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const TEST_LIST = Object.freeze({ id: 'addresses', name: 'Test addresses', codes: ['ETH_0_1'], template: "m/44'/60'/0'/1/{i}" })

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function testListFiles () {
  return siteFiles(ROOT)
}

/** The declaration of the list. @param {{ id?: string, name?: string, codes?: string[] }} [options] */
export function testList ({ id = TEST_LIST.id, name = TEST_LIST.name, codes = [...TEST_LIST.codes] } = {}) {
  return { type: 'address-list', id, name, codes, hosting: 'page', entry: 'index.html' }
}

/**
 * The files of a site that offers the list.
 * @param {{ version?: string, behaviour?: { template?: string } } & Parameters<typeof testList>[0]} [options]
 * @returns {Record<string, string>} path -> content
 */
export function testListSiteFiles ({ version = '1.0.0', behaviour = {}, ...list } = {}) {
  const files = { ...testListFiles(), 'behaviour.js': `window.listDefaults = ${JSON.stringify(behaviour)}\n` }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'addresses.fixture.example',
      name: 'Addresses fixture',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [testList(list)]
    })
  }
}
