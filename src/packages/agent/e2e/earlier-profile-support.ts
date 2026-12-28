// The profile an earlier build left, as that build wrote it: the agent it shipped ran at https://agent.orivon.invalid as a row of its own. The person had it write three files in one conversation
// ("Build a small page"), put it in Edit automatically, set a daily limit of 123,456 tokens, and left "Change where your names point" and "Publish files to Swarm" off, everything else on. Cut to the
// files that hold the agent: its records, its limit, its mode and its storage.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

interface Recorded { readonly files: Readonly<Record<string, { readonly json: unknown } | { readonly base64: string }>> }

export const EARLIER_LIMIT = 123_456
export const EARLIER_PROMPT = 'Build a small page'

/** Writes the recorded profile into `dir`. */
export function writeEarlierProfile (dir: string): void {
  const { files } = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'earlier-profile.json'), 'utf8')) as Recorded
  for (const [path, held] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), 'json' in held ? JSON.stringify(held.json) : Buffer.from(held.base64, 'base64'))
  }
}
