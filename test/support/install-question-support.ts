// The questions the visual specs put to the question panel for an install, built by the function the browser asks with so what is drawn
// is what an install draws.
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import { describeInstall } from '../../src/main/integrations/install-prompt.js'
import type { PromptItem } from '../../src/main/integrations/install-prompt.js'
import { ACCOUNT_DETAIL } from '../../src/main/integrations/install-plan.js'
import { BROAD_RISK, integrationGrantRow } from '../../src/standards/risk-table.js'
import { HID_DETAIL, hidWords } from '../../src/main/integrations/capability-words.js'

/** The question an install of a Web3 Score provider draws: its own grant, a switch for running in the background, and the one code it reads, answered by Helios. */
export function installQuestion (): QuestionSpec {
  const item: PromptItem = {
    id: 'https://score.example#score',
    name: 'Attila Score',
    type: 'web3-score',
    grants: [
      { id: 'web3-score', risk: 6, words: 'Judges every site you visit', optional: false },
      { id: 'background', risk: 6, words: 'Runs while the browser runs', optional: true }
    ],
    uses: [{
      code: 'ETH_NET_0_1_READONLY',
      optional: false,
      why: 'To read the contracts a site is built on.',
      defined: true,
      official: true,
      reachesKeys: false,
      groups: [{ id: 'read', words: 'Read your Ethereum balances and contract state', risk: 2, section: 'read', reach: 'free' }],
      flags: [],
      answeredBy: [{ id: 'builtin:helios', name: 'Helios', where: 'this computer' }]
    }],
    titles: { ETH_NET_0_1_READONLY: 'Ethereum network' },
    conformance: { passed: 12, answered: 0, ran: 12, skipped: 0, failed: [] }
  }
  return describeInstall({ origin: 'https://score.example', score: { level: undefined, badge: { level: 3, by: 'Attila' } }, items: [item] }).question
}

/** The question an install of a hardware wallet's Account draws: its own grant and, in the broad grants' red, the row for the USB devices it asks for. */
export function hidInstallQuestion (): QuestionSpec {
  const own = integrationGrantRow('account')
  const item: PromptItem = {
    id: 'https://ledger.example#ledger',
    name: 'Ledger Account',
    type: 'account',
    grants: [
      { id: 'account', risk: own.risk, words: own.words, optional: false },
      { id: 'capability:devices.hid', risk: BROAD_RISK, words: hidWords(['vendor=2c97']), optional: false, own: true, capability: 'devices.hid', detail: HID_DETAIL }
    ],
    uses: [],
    titles: {},
    conformance: undefined
  }
  return describeInstall({ origin: 'https://ledger.example', score: { level: undefined, badge: { level: 3, by: 'Attila' } }, items: [item] }).question
}

/** The question an install of a third-party Account whose keys are held elsewhere draws: the severe grant that names what an Account can do, and the one transport it reaches its keys through. */
export function accountInstallQuestion (): QuestionSpec {
  const own = integrationGrantRow('account')
  const item: PromptItem = {
    id: 'https://keys.example#keys',
    name: 'Savings Account',
    type: 'account',
    grants: [{ id: 'account', risk: own.risk, words: own.words, optional: false, detail: ACCOUNT_DETAIL }],
    uses: [{
      code: 'BTC_NET_0_1',
      optional: false,
      // Markup in the reason: the question draws the characters, never the element.
      why: 'To reach the keys it holds for <b>you</b> & nobody else.',
      defined: true,
      official: true,
      reachesKeys: false,
      groups: [{ id: 'read', words: 'Read your Bitcoin balances and history', risk: 2, section: 'read', reach: 'free' }],
      flags: [],
      answeredBy: [{ id: 'builtin:btc-node', name: 'Bitcoin node', where: 'this computer' }]
    }],
    titles: { BTC_NET_0_1: 'Bitcoin network' },
    conformance: undefined
  }
  return describeInstall({ origin: 'https://keys.example', score: { level: undefined, badge: { level: 3, by: 'Attila' } }, items: [item] }).question
}
