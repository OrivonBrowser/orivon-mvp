// The files of a site that brings the token support of its own coin, which it lets the person run for the site alone, and the standard that
// defines the coin. The support uses the person's account, so the first use asks "Account (specific)". The standard is installed by a spec
// through the real install (a site's own standard has no other way into the browser); the support is never installed.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const ONTHEFLY_CRYPTO_SITE = 'tokensite.eth'
export const ONTHEFLY_CRYPTO_CODE = 'TOKEN_0_1@tokensite.eth'
/** The path the support signs and derives keys at; no coin of Orivon's own derives anything under it. */
export const ONTHEFLY_CRYPTO_PATH = "m/44'/9999'/0'/0/0"

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex')

/**
 * The declarations, by the id a spec names them with. `support` runs on the fly for the site alone; `plain` is the same page without the mark, so a
 * spec can see that only a marked one is offered.
 * @returns {Record<string, object>}
 */
export function onTheFlyCryptoDeclarations () {
  const standard = readFileSync(join(ROOT, 'standards/token-0-1.json'), 'utf8')
  const support = { type: 'crypto', id: 'support', name: 'TOKEN support', codes: [ONTHEFLY_CRYPTO_CODE], entry: 'token.html', onTheFly: true, uses: [{ code: 'ACCOUNT_0_1', why: 'It works out your token keys and asks you to sign.' }] }
  return {
    standard: { type: 'standard', id: 'token-standard', name: 'Token standard', code: ONTHEFLY_CRYPTO_CODE, module: 'standards/token-0-1.json', hash: sha256(standard) },
    support,
    plain: { ...support, id: 'plain', name: 'Plain TOKEN support', onTheFly: false }
  }
}

/**
 * @param {{ id?: string, version?: string, net?: boolean, declare?: Array<'standard' | 'support' | 'plain'> }} [options]
 *   `id`: the app id; `net`: the manifest declares one `https.connect` capability, so the first visit asks and the site is registered as an app;
 *   `declare`: which declarations the manifest carries, all but `plain` by default
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function onTheFlyCryptoSiteFiles ({ id = 'tokensite.example', version = '1.0.0', net = false, declare = ['standard', 'support'] } = {}) {
  const files = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
  const all = onTheFlyCryptoDeclarations()
  const integrations = declare.map((each) => all[each])
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id,
      name: 'Token site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: net ? { net: { https: { connect: ['api.example.com:443'] } } } : {},
      standards: [ONTHEFLY_CRYPTO_CODE],
      ...(integrations.length === 0 ? {} : { integrations })
    })
  }
}
