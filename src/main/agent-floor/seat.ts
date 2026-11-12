// Where the floors of an AI agent and the person's two questions are kept once they exist. The standards make the gate, the shell makes the
// questions, and Stop and the report reach the gate from other subsystems, so none of them names another. Until the shell seats the questions
// nothing can be asked, and the gate refuses every call that would need the person.
import type { AgentCounts } from './counts.js'
import type { AgentAsks, AgentGate } from './gate.js'
import type { AgentReads } from './reads.js'

export interface AgentFloors {
  readonly gate: AgentGate
  readonly counts: AgentCounts
}

let floors: AgentFloors | undefined
let asks: AgentAsks | undefined
let reads: AgentReads | undefined

export function seatAgentFloors (next: AgentFloors | undefined): void {
  floors = next
}

/** The gate and the counts of this process's standards, or undefined before they are made. */
export const agentFloors = (): AgentFloors | undefined => floors

export function seatAgentAsks (next: AgentAsks | undefined): void {
  asks = next
}

/** The questions, or undefined while the shell has not seated them. */
export const agentAsks = (): AgentAsks | undefined => asks

/** What an AI agent has been shown and what it may read unasked, or undefined before the standards make it. */
export function seatAgentReads (next: AgentReads | undefined): void {
  reads = next
}

export const agentReads = (): AgentReads | undefined => reads
