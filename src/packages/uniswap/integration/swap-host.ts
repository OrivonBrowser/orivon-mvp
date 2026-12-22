// The Uniswap integration's hidden page, as the browser serves it from the files of its packet: it answers `FACILITATOR_0_2` for the browser's payments. It reaches no server and
// holds no key: it reads the pools through the person's Ethereum node, and writes the transactions the browser asks the person to sign.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createSwapRow } from './swap-row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide('FACILITATOR_0_2', createSwapRow(surface))
