// The nodes a test build's router asks at the turn of the browser's own node (ORIVON_TEST_NODE_RPC, src/main/standards/fixture-node.ts) for a suite that gives
// its chain as ORIVON_TEST_ETH_RPC: the one place that says which module code each network answers, so the core names none. A bare origin is
// mainnet's, `<network>=<origin>` another network's; ORIVON_TEST_ETH_PROVEN_BLOCK is the block mainnet's answers about code and storage read as proven at.

const CODE_OF_NETWORK = { mainnet: 'ETH_NET_0_1', sepolia: 'SEPOLIA_NET_0_1', hoodi: 'HOODI_NET_0_1' }
const WHOLE_NUMBER = /^[0-9]{1,15}$/

/**
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {string | undefined} The value for ORIVON_TEST_NODE_RPC, or undefined when the suite names no chain or one the core refuses on its own.
 */
export function fixtureNodesOf (env) {
  const raw = env['ORIVON_TEST_ETH_RPC']
  if (raw === undefined) return undefined
  const provenText = env['ORIVON_TEST_ETH_PROVEN_BLOCK']?.trim()
  const provenBlock = provenText !== undefined && WHOLE_NUMBER.test(provenText) ? Number(provenText) : undefined
  const nodes = {}
  for (const entry of raw.split(',').map((item) => item.trim()).filter((item) => item !== '')) {
    const named = /^([a-z]+)=(.*)$/.exec(entry)
    const network = named?.[1] ?? 'mainnet'
    const code = Object.hasOwn(CODE_OF_NETWORK, network) ? CODE_OF_NETWORK[network] : undefined
    if (code === undefined) continue
    nodes[code] = { endpoint: (named?.[2] ?? entry).trim(), ...(network === 'mainnet' && provenBlock !== undefined && { provenBlock }) }
  }
  return Object.keys(nodes).length === 0 ? undefined : JSON.stringify(nodes)
}
