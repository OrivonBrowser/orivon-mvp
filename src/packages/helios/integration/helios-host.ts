// The Helios package's hidden page, as the browser serves it from the files it ships: it provides the Ethereum read codes from the light client it runs, like any network
// node a site offers. Nothing starts at load: a client starts at the first call of a code and is given back when it has been idle for a while.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createChainImplementation } from './chain-implementation.js'
import { createChainSource } from './chain-source.js'
import { storedCheckpoints } from './checkpoints.js'
import { ETHEREUM_CODE, HOODI_CODE, SEPOLIA_CODE } from './declaration.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

// The page's own `fetch`, taken before a light client puts its own in front of it: the requests of every client leave through it.
const routed = globalThis.fetch.bind(globalThis)
const fetch = async (url: string, init?: RequestInit): Promise<Response> => await routed(url, init)
const store = storedCheckpoints(window.localStorage)

surface.provide(ETHEREUM_CODE, createChainImplementation({ host: surface, source: createChainSource({ network: 'mainnet', fetch, store }) }))
surface.provide(SEPOLIA_CODE, createChainImplementation({ host: surface, network: 'sepolia', source: createChainSource({ network: 'sepolia', fetch, store }) }))
surface.provide(HOODI_CODE, createChainImplementation({ host: surface, network: 'hoodi', source: createChainSource({ network: 'hoodi', fetch, store }) }))
