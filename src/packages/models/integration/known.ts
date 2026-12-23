// The maker's public id and name of a model, said beside each entry of `models()` so that the browser lists one model once however many providers offer it (`LLM_0_1` `known`).
import type { EngineModel, ModelEngine } from '../engine-port.js'
import type { ConnectionKind } from '../gui-wire.js'

export type ListedModel = EngineModel & { readonly known?: { readonly id: string, readonly name: string } }

export async function listedModel (engine: Pick<ModelEngine, 'knownOf'>, kind: ConnectionKind, model: EngineModel): Promise<ListedModel> {
  const known = await engine.knownOf(kind, model.id)
  return { ...model, ...(known === undefined ? {} : { known }) }
}
