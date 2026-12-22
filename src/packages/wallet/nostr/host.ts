// The Nostr Crypto's script, run as a Worker: it answers `CRYPTO_RULES_0_2` for NOSTR_0_1 and nothing else. The browser runs it sealed (no document, storage or network of its own) and calls it only for the
// person's wallet; it holds no key and reads no network.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createNostrRules } from './provider.js'

const surface = (self as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this script is run by the browser as an integration')

surface.provide('CRYPTO_RULES_0_2', createNostrRules())
