// The Ethereum Crypto's script, run as a Worker: it answers `CRYPTO_RULES_0_2` for ETH_0_1 and nothing else. The browser runs it sealed (no document, storage or network of its own) and
// calls it only for the person's wallet; it reads the chain through the browser's `ETH_NET_0_1_READONLY` and holds no key.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createEthRules } from './provider.js'
import { createEthTold } from './told/rules.js'

const surface = (self as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this script is run by the browser as an integration')

// One for the page: `landed` answers from what the second reading kept.
const second = createEthTold()
surface.provide('CRYPTO_RULES_0_2', { ...createEthRules({ told: second.told, toldRisk: second.risk }), ...second.functions })
