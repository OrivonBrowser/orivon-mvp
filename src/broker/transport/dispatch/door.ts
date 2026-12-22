// door.* -- the calls of a page door (`window.<name>` an integration's declaration drew), split out of ../ipc.ts's dispatch() switch like ./compat.ts. A door has no authority of
// its own: main's handler (`ctx.compat.doors`) acts as the page's origin through the same questions and calls `orivon.use` makes.

import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { ControlCtx } from '../control-ctx.js'
import type { CompatEvent, CompatReply } from '../compat-validation.js'
import { isDoorRequest, isDoorWait } from '../door-validation.js'
import type { ControlMethod } from '../ipc-validation.js'
import type { ControlEvent } from '../relay/port-transport.js'
import { toolsFor } from './page-tools.js'

export type DoorControlMethod = Extract<ControlMethod, `door.${string}`>

export async function dispatchDoor (
  broker: Broker,
  origin: string,
  method: DoorControlMethod,
  payload: unknown,
  ctx: ControlCtx | undefined,
  event: ControlEvent,
  abandoned: AbortSignal,
  windowForSender?: (sender: unknown) => unknown
): Promise<CompatReply | readonly CompatEvent[] | null> {
  const doors = ctx?.compat?.doors
  switch (method) {
    case 'door.request': {
      if (!isDoorRequest(payload)) throw fail('invalid', 'door.request requires { door: string, method: string, args: array }')
      if (doors === undefined) throw fail('unavailable', 'this browser has no such provider to offer')
      return await doors.request(origin, payload, toolsFor(broker, origin, ctx, event, abandoned, windowForSender))
    }
    // Main ends the wait by its own clock, never by `timeoutMs`.
    case 'door.wait': {
      if (!isDoorWait(payload)) throw fail('invalid', 'door.wait requires { door: string }')
      if (doors === undefined) throw fail('unavailable', 'this browser has no such provider to offer')
      return await doors.wait(origin, { door: payload.door, frame: event.senderFrame }, toolsFor(broker, origin, ctx, event, abandoned, windowForSender))
    }
    default: {
      const unrouted: never = method
      throw fail('internal', `unrouted door control method: ${unrouted as string}`)
    }
  }
}
