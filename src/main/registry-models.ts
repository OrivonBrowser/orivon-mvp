// The published slot behind the person's model connections: read by the health of the registry's rows and by the bug report, written once by the
// standards' installer. It is a slot beside `SubsystemContext` rather than a field of it; a reader asks `modelsSlot.get(ctx)` and treats `undefined` as
// no connections. Tied to Electron through the context type; imports nothing from electron at runtime.
import type { SubsystemContext } from './registry.js'
import type { ModelService } from './standards/model-providers/model-service.js'
import { createPublishedSlot } from './published-slot.js'

export const modelsSlot = createPublishedSlot<ModelService>('models', 'a second one would keep a second list of the person\'s connections and a second copy of their keys, so a connection removed from one would still answer from the other')

/** The one sanctioned way to set the models of a context -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishModels (ctx: SubsystemContext, models: ModelService): void {
  modelsSlot.publish(ctx, models)
}
