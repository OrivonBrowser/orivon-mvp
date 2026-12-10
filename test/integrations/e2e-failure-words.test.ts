// A hosted integration that fails a call, declines it (`orivonIntegration.refusal`) or reaches a limit it keeps (`orivonIntegration.limit`) gives the words the asker is told,
// and they reach the asker under the integration's name for a function that reads and for one that writes alike: a failed write ends `timeout`, so no later provider is handed
// the same bytes, and says why. A write the node says sent and kept nothing (`orivonIntegration.unsent`) ends `unavailable` instead, with its words, and the walk ends there: no provider after the node is handed the transaction.
// The reason a refusal or a limit is made with stays in the integration's log. A decline or a limit made with no words is told in the browser's own.
// Two page nodes of test/apps/integrations/node-pages/eth/ stand in the person's order, each providing the whole code and failing the transaction it is handed as its second byte says.
// The words are read from the router's answer to the browser's own call, which fails as it fails a site's call.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-failure-words.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { launchProofNodes, NODE_ADDRESSES, NODE_LIMIT_WORDS, NODE_NAME, NODE_REFUSAL_WORDS, NODE_TRANSACTIONS, NODE_UNSENT_WORDS, NODE_WRITE_WORDS } from './answer-proof-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
const SEND = 'sendRawTransaction'
const transaction = (bytes: readonly number[]): Uint8Array => new Uint8Array([...bytes, 0, 0, 0, 0])

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:integration-fails-in-its-own-words] the words an integration gives for a failed write, a declined call and a limit reach the asker under its name, and a write ends timeout with them, unless the node says it sent and kept nothing, which ends unavailable and ends the walk', async () => {
  await runPhase('failure-words', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[failure-words] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchProofNodes({ broadcasts: true })
    try {
      await run.order('plain')

      // ---- a write ----
      const failed = await run.routedBy('plain', SEND, [transaction(NODE_TRANSACTIONS.fails)])
      check('a write the node fails in words ends timeout, and the asker is told the words under the node\'s name', !failed.ok && failed.code === 'timeout' && failed.message === `${NODE_NAME}: ${NODE_WRITE_WORDS}`, JSON.stringify(failed))
      const unsent = await run.routedBy('plain', SEND, [transaction(NODE_TRANSACTIONS.sentNothing)])
      check('a write the node says sent and kept nothing ends unavailable, not timeout, and the asker is told the words under the node\'s name', !unsent.ok && unsent.code === 'unavailable' && unsent.message === `${NODE_NAME}: ${NODE_UNSENT_WORDS}`, JSON.stringify(unsent))
      // No node is named: the call walks the person's order, and the first node's own words end it, so the second node is never handed the transaction.
      await run.forgetState()
      const walked = await run.routed(SEND, [transaction(NODE_TRANSACTIONS.sentNothing)])
      check('a write the first node of the person\'s order says sent and kept nothing is told in that node\'s words as unavailable, and the walk ends there', !walked.ok && walked.code === 'unavailable' && walked.message === `${NODE_NAME}: ${NODE_UNSENT_WORDS}`, JSON.stringify(walked))
      const first = await run.sentTo('plain')
      const second = await run.sentTo('proving')
      check('the first node was handed the transaction once, and the second node of the order was handed nothing', first.length === 1 && second.length === 0, JSON.stringify({ first, second }))
      const declined = await run.routedBy('plain', SEND, [transaction(NODE_TRANSACTIONS.declines)])
      check('a write the node declines with words ends invalid in those words, under the node\'s name, and the reason it logs is not told', !declined.ok && declined.code === 'invalid' && declined.message === `${NODE_NAME}: ${NODE_REFUSAL_WORDS}`, JSON.stringify(declined))
      const limited = await run.routedBy('plain', SEND, [transaction(NODE_TRANSACTIONS.limits)])
      check('a write that reaches a limit the node keeps ends limit in the node\'s words, under its name', !limited.ok && limited.code === 'limit' && limited.message === `${NODE_NAME}: ${NODE_LIMIT_WORDS}`, JSON.stringify(limited))
      const bare = await run.routedBy('plain', SEND, [transaction(NODE_TRANSACTIONS.declinesBare)])
      check('a write declined with a reason and no words is told in the browser\'s own wording, and the reason stays out of it', !bare.ok && bare.code === 'invalid' && !bare.message.includes('log:') && !bare.message.includes(NODE_NAME), JSON.stringify(bare))

      // ---- a read ----
      const refused = await run.askedBy('plain', NODE_ADDRESSES.refuseSaying)
      check('a read the node declines with words ends invalid in those words under the node\'s name, and the reason it logs is not told', !refused.routed.ok && refused.routed.code === 'invalid' && refused.routed.message === `${NODE_NAME}: ${NODE_REFUSAL_WORDS}`, JSON.stringify(refused.routed))
      const limitedRead = await run.askedBy('plain', NODE_ADDRESSES.limitSaying)
      check('a read that reaches a limit the node keeps ends limit in the node\'s words under its name', !limitedRead.routed.ok && limitedRead.routed.code === 'limit' && limitedRead.routed.message === `${NODE_NAME}: ${NODE_LIMIT_WORDS}`, JSON.stringify(limitedRead.routed))
      const plain = await run.askedBy('plain', NODE_ADDRESSES.decline)
      check('a read declined with a reason and no words is told in the browser\'s own wording', !plain.routed.ok && plain.routed.code === 'invalid' && !plain.routed.message.includes(NODE_NAME), JSON.stringify(plain.routed))
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)
