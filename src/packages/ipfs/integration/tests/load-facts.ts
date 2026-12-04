// The rows a protocol declaration brings, as the registry reads them: the facts that decide where each lands in the person's order.
import type { Integration } from '../../../../contracts/index.js'
import { declaredRowsOf } from '../../../../integrations/load-rows.js'

export function loadRowFactsOf (declaration: Integration): Array<{ id: string | undefined, record: string, place: string, mode: string }> {
  return declaredRowsOf(declaration).map((facts) => ({ id: facts.rowId, record: facts.record, place: facts.place, mode: facts.mode }))
}
