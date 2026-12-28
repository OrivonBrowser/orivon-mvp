// An earlier version kept a record of the model calls in the profile, in clear, with the site that asked for each. Nothing in this browser reads it or clears it, so it is deleted when the browser starts.
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const EARLIER_CALL_RECORD = 'model-calls.json'

export function dropEarlierCallRecord (folder: string | undefined): void {
  if (folder === undefined) return
  try {
    // A write that never finished left its temporary file beside the record, with the same lines.
    for (const name of readdirSync(folder)) {
      if (name === EARLIER_CALL_RECORD || name.startsWith(`${EARLIER_CALL_RECORD}.`)) rmSync(join(folder, name), { force: true })
    }
  } catch (error) {
    console.warn('the earlier record of model calls could not be deleted', error)
  }
}
