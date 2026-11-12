// The words that must never reach the bug report of an AI agent: the file and task a model named, and an address of any spelling a content id takes.
// A CIDv0 is `Qm` and 44 base58 characters (no 0, O, I or l), matched apart so that the case-blind words around it do not loosen its alphabet.

const WORDS = /note\.txt|Keep the note|ipfs:\/\/|bafy|bafk/i
const CID_V0 = /Qm[1-9A-HJ-NP-Za-km-z]{44}/

/** Whether `text` holds a word of the calls the agent made or an address it read. */
export function holdsAgentWords (text: string): boolean {
  return WORDS.test(text) || CID_V0.test(text)
}
