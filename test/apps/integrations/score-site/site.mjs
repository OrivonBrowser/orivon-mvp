// The files of a site that offers integrations, and of the second site two of them point at (a provider and a feed). The spec decides which
// declarations a build makes, so one site can be changed between two installs. A spec that adds two of these sites to one browser gives each its
// own `appId`: the first site to add a package name holds it.

const SUBJECTS = ['website', 'operation', 'integration']

/**
 * @param {{ appId?: string, version?: string, scoreAddress: string, feedUrl: string, searchUrl?: string, suggestUrl?: string, scoreName?: string, standard?: { code: string, file: string, body: string, hash: string }, declare?: string[] }} options
 *   `appId`: the package name the manifest declares; `scoreAddress`: where the provider answers; `feedUrl`: the catalogue's feed, as `ipfs://<cid>`; `standard`: the module the site defines, with the SHA-256 of its file; `declare`: the ids to declare, by default all of them
 * @returns {Record<string, string>} path -> content
 */
export function scoreSiteFiles (options) {
  const { appId = 'score.site.example', version = '1.0.0', scoreAddress, feedUrl, searchUrl = 'https://search.example/?q=%s', suggestUrl, scoreName = 'Site score', standard } = options
  const all = [
    { type: 'web3-score', id: 'score', name: scoreName, address: scoreAddress, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read the contracts a site is built on.' }] },
    { type: 'catalogue', id: 'catalogue', name: 'Site catalogue', feed: feedUrl },
    { type: 'search', id: 'search', name: 'Site search', url: searchUrl, ...(suggestUrl === undefined ? {} : { suggest: suggestUrl }), background: true },
    ...(standard === undefined ? [] : [{ type: 'standard', id: 'trade', name: 'Trade', code: standard.code, module: standard.file, hash: standard.hash }])
  ]
  const wanted = options.declare ?? all.map((declaration) => declaration.id)
  const integrations = all.filter((declaration) => wanted.includes(declaration.id))
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>Score site</title><body>Score site ${version}</body>`,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Score site',
      version,
      entry: 'index.html',
      ...(standard === undefined ? {} : { assets: [standard.file] }),
      capabilities: {},
      integrations
    }),
    ...(standard === undefined ? {} : { [standard.file]: standard.body })
  }
}

/**
 * The files of the site a provider is published at: in the Web3 Score format, a descriptor and an empty bucket for
 * each output under `score/`, as a build of the provider's tooling lays them out.
 * @returns {Record<string, string>} path -> content
 */
export function providerFiles (name = 'Fixture provider') {
  return {
    'score/provider.json': JSON.stringify({ standard: 'orivon-web3-score/1', name, bucketHexChars: 1 }),
    ...Object.fromEntries(SUBJECTS.map((subject) => [`score/${subject}/0.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject, bucket: '0', entries: [] })]))
  }
}
