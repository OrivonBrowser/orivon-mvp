// The Nostr Crypto's hidden page: it answers `CRYPTO_RULES_0_2` for NOSTR_0_1 and nothing else. The browser runs this page sealed (no network of its own, a session of its own) and calls it only for the
// person's wallet; it holds no key and reads no network.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createNostrRules } from './provider.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

surface.provide('CRYPTO_RULES_0_2', createNostrRules())
