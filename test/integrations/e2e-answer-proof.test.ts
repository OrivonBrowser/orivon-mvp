// A hosted integration says its answer is proven (`context.prove`), another asks for proof of what it is told (`use` with `proof`), and a failure of
// `orivonIntegration.unavailable(words)` reaches the asker in its words under the integration's name. Two page nodes of
// test/apps/integrations/node-pages/eth/ stand in the person's order: one calls `prove`, the other does not. A call the plain node answers asks the
// browser for a balance of its own inside the call, and the page records what came back. The words are read from the router's answer to the browser's own
// call, which fails as it fails a site's call.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-answer-proof.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { launchProofNodes, NODE_ADDRESSES, NODE_NAME, OTHER_WORDS, PROVEN_BLOCK, SENTENCE } from './answer-proof-support.js'
import type { Asked } from './answer-proof-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
/** The balance both nodes hold for the address the plain node asks for. */
const BALANCE = '0x2a'
const KNOWN = NODE_ADDRESSES.known

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:integration-says-its-answer-is-proven] [app:integration-asks-for-proof-of-an-answer] [app:integration-fails-in-its-own-words] a node says its answer is proven, another asks for proof and reads it, and a failure reaches the asker in the node\'s own words under its name', async () => {
  await runPhase('answer-proof', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[answer-proof] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchProofNodes()
    try {
      const askedOnPlain = async (address: string): Promise<{ readonly asked: Asked | undefined, readonly detail: string }> => {
        const { routed, asked } = await run.askedBy('plain', address)
        return { asked: asked[0], detail: JSON.stringify({ routed, asked }) }
      }

      // ---- the plain node is first: the nested call is answered by a node that does not prove ----
      await run.order('plain')
      const unproven = await askedOnPlain(NODE_ADDRESSES.askWith)
      check('asked with proof, the node that does not prove answers first: the value comes with proven false and no block', unproven.asked?.proof === 'with' && unproven.asked.value === BALANCE && unproven.asked.proven === false && unproven.asked.block === null, unproven.detail)

      const bare = await askedOnPlain(NODE_ADDRESSES.askPlain)
      check('asked without proof, the answer is the bare value, as a node that proves it or not', bare.asked?.proof === 'none' && bare.asked.answer === BALANCE, bare.detail)

      // ---- the proving node is first: its mark is read ----
      await run.order('proving')
      const proven = await askedOnPlain(NODE_ADDRESSES.askWith)
      check(`asked with proof, the node that proves answers first: the value comes with proven true at block ${String(PROVEN_BLOCK)}`, proven.asked?.proof === 'with' && proven.asked.value === BALANCE && proven.asked.proven === true && proven.asked.block === PROVEN_BLOCK, proven.detail)
      const bareAgain = await askedOnPlain(NODE_ADDRESSES.askPlain)
      check('and a caller that did not ask for proof is still answered with the bare value, so it learns nothing of whether the node proves', bareAgain.asked?.proof === 'none' && bareAgain.asked.answer === BALANCE, bareAgain.detail)

      // ---- only: the plain node is passed over and the walk goes on to the one that proves ----
      await run.order('plain')
      const only = await askedOnPlain(NODE_ADDRESSES.askOnly)
      check('asked for proof only, the unproven answer of the plain node is passed over and the proving node answers proven at its block', only.asked?.proof === 'only' && only.asked.value === BALANCE && only.asked.proven === true && only.asked.block === PROVEN_BLOCK, only.detail)
      check('both nodes were asked, the plain one first and passed over', JSON.stringify([await run.read('plain'), await run.read('proving')]) === JSON.stringify([[KNOWN], [KNOWN]]))

      // ---- only, with no node that proves ----
      await run.proves('proving', false)
      const none = await askedOnPlain(NODE_ADDRESSES.askOnly)
      check('asked for proof only when no node proves, the call ends unavailable', none.asked?.proof === 'only' && none.asked.failed === 'unavailable', none.detail)
      await run.proves('proving', true)

      // ---- the words ----
      const said = await run.askedBy('plain', NODE_ADDRESSES.saySentence)
      check('a failure in words the node was given reaches the asker in those words under the node\'s name', !said.routed.ok && said.routed.code === 'unavailable' && said.routed.message === `${NODE_NAME}: ${SENTENCE}`, JSON.stringify(said.routed))
      const other = await run.askedBy('plain', NODE_ADDRESSES.sayOther)
      check('a failure in any other text reaches the asker the same way, under the node\'s name', !other.routed.ok && other.routed.code === 'unavailable' && other.routed.message === `${NODE_NAME}: ${OTHER_WORDS}`, JSON.stringify(other.routed))
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)
