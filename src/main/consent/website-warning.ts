// What the code-grant question says more when the page asking for the person's AI model is an ordinary website, one the
// broker holds no manifest for, instead of a Web3site. A website's code is whatever its server sends, so the words say what
// a Web3site's code is held to and this page's is not, and nothing about what a Web3site does with it.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { CodeGrantRow } from './code-grant-words.js'

/** The one code whose question a website's warning is added to: the standard that sends the person's conversation to a model. */
const LANGUAGE_MODEL_CODE = 'LLM_0_1'
const LANGUAGE_MODEL_GROUP = 'respond'

/** The sentence the question's message starts with, which the warning style draws as its headline. */
export const WEBSITE_WARNING_LEAD = 'This is an ordinary website, not a Web3site.'

/** The lines above the buttons of a website's question, shown as written. */
export const WEBSITE_WARNING_DETAIL = [
  'A Web3site\'s code is fixed by its address and checked against it when it loads. This page\'s code is whatever its server sends, and the server can change it at any time.',
  'If you allow this, the page can send your AI model anything it likes, read every answer, and send the answers anywhere on the web. It spends your model\'s usage up to the limit below.'
].join('\n')

/** The line about the buttons that need a second press. */
export const WEBSITE_WARNING_NOTE = 'Press Only this time or Allow on this site twice: Orivon cannot check the code of this page.'

/** True when a row asks the model to respond, whichever profile of the code it names: the question a website gets the warning on. */
export function warnsWebsite (rows: readonly CodeGrantRow[]): boolean {
  return rows.some((row) => row.group === LANGUAGE_MODEL_GROUP && moduleCodeOf(row.code) === LANGUAGE_MODEL_CODE)
}
