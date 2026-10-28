// The files of a site that offers integrations, and of the second site two of them point at (a provider and a feed). The spec decides which
// declarations a build makes, so one site can be changed between two installs.

const SUBJECTS = ['website', 'operation', 'connection']

/**
 * @param {{ version?: string, scoreAddress: string, feedUrl: string, searchUrl?: string, suggestUrl?: string, scoreName?: string, standard?: { code: string, file: string, body: string, hash: string }, declare?: string[] }} options
 *   `scoreAddress`: where the provider answers; `feedUrl`: the catalogue's feed; `standard`: the module the site defines, with the SHA-256 of its file; `declare`: the ids to declare, by default all of them
 * @returns {Record<string, string>} path -> content
 */
export function scoreSiteFiles (options) {
  const { version = '1.0.0', scoreAddress, feedUrl, searchUrl = 'https://search.example/?q=%s', suggestUrl, scoreName = 'Site score', standard } = options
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
      id: 'score.site.example',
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
 * The files of the site a provider and a feed are published at: in the Web3 Score format, a descriptor and an empty bucket for
 * each output under `score/`, as a build of the provider's tooling lays them out, and the catalogue's feed.
 * @returns {Record<string, string>} path -> content
 */
export function providerFiles (name = 'Fixture provider') {
  return {
    'score/provider.json': JSON.stringify({ standard: 'orivon-web3-score/1', name, bucketHexChars: 1 }),
    ...Object.fromEntries(SUBJECTS.map((subject) => [`score/${subject}/0.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject, bucket: '0', entries: [] })])),
    'catalogue.json': JSON.stringify({ format: 'orivon-catalogue/1', entries: [{ address: 'ipfs://bafyfixture', name: 'Fixture entry' }] })
  }
}
