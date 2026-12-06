// The Account's hidden page: it answers `ACCOUNT_0_1` from the accounts it keeps in its own storage, runs its first-run account, and keeps in memory a phrase the panel hands it when nothing can seal
// one. The browser runs this page sealed (no network, a session of its own) and calls it only for the person's wallet; the phrase never leaves this page and the panel, which shares its session.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createBook } from './book.js'
import { answerAfterFirstRun, reportFirstRun, runFirst } from './first-run.js'
import { HOST_CHANNEL, isMemoryImport } from './channel.js'
import { createProvider } from './provider.js'
import { AccountSigner } from './signer.js'
import { indexedDbStore } from './store.js'

/** The package name a test build's values are read under. */
const TEST_VALUE_NAME = 'orivon.wallet'

type Surface = OrivonIntegrationHost & { readonly testValue?: (name: string) => string | undefined }

const surface = (window as unknown as { orivonIntegration?: Surface }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

const store = indexedDbStore()
const book = createBook({ store, secrets: surface.secrets })
const provider = createProvider({ book, store, signer: new AccountSigner(), log: (message) => { console.warn(message) } })

const channel = new BroadcastChannel(HOST_CHANNEL)
channel.onmessage = (event: MessageEvent<unknown>) => {
  if (!isMemoryImport(event.data)) return
  const { nonce, phrase, label } = event.data
  channel.postMessage({ type: 'memory-imported', nonce, ok: provider.keepInMemory(phrase, label) !== null })
}

const condition = (id: string, words?: string): void => { surface.condition(id, words) }
const firstRun = runFirst({ book, provider, testPhrase: surface.testValue?.(TEST_VALUE_NAME) })
  .then((outcome) => { reportFirstRun(outcome, condition) })
  .catch(() => { reportFirstRun('failed', condition) })
// The browser lists the accounts as soon as it starts this page, and keeps what it read: the list is answered once the first run has made the first account.
const accountList = provider.implementation['accountList']
if (accountList === undefined) throw new Error('the provider has no list of accounts')
surface.provide('ACCOUNT_0_1', { ...provider.implementation, accountList: answerAfterFirstRun(accountList as () => Promise<unknown>, firstRun) })
