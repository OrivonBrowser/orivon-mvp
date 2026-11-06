// The published slot behind the person's Claude connection: read by the health of the registry's rows and by the screen that connects it, written
// once by the standards' installer. A slot beside `SubsystemContext` like `registry-models.ts`; a reader treats `undefined` as no connection.
// Tied to Electron through the context type; imports nothing from electron at runtime.
import type { SubsystemContext } from './registry.js'
import type { ClaudeCodeService } from './standards/claude-code/claude-code-service.js'
import { createPublishedSlot } from './published-slot.js'

export const claudeCodeSlot = createPublishedSlot<ClaudeCodeService>('claudeCode', 'a second one would keep a second record of the sessions of the person\'s Claude Code, so a disconnect of one would leave the other answering')

/** The one sanctioned way to set the Claude connection of a context: same guarantee, same reason as `publishModels`. */
export function publishClaudeCode (ctx: SubsystemContext, service: ClaudeCodeService): void {
  claudeCodeSlot.publish(ctx, service)
}
