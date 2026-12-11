// What the specs of the hosted roads share: telling a run which names stand for public servers, and reading what the roads refused. A hosted model or sign-in
// service is judged by where its name leads and where its answers connect, and a fixture is on this computer, so a spec names the fixtures it means to reach
// (their connection is let through), the names that look public when they are looked up but connect to this computer (a name whose answer changed) and the names
// that lead to this computer when they are looked up.
import type { ElectronApplication } from 'playwright'
import type { HostedRoadsReading } from '../../src/main/diagnostics/diagnostics-facts.js'

interface WebFetchSeam {
  fixtures: (names: string[], ports: string[], rebinding: string[], inside: string[]) => void
  hostedRoads: () => HostedRoadsReading
}

/** The names a launch argument `--host-resolver-rules=MAP <name> <address>, ...` sends to this computer, the catch-all rule left out. */
export function mappedNames (args: readonly string[]): string[] {
  const names = new Set<string>()
  for (const arg of args) {
    if (!arg.startsWith('--host-resolver-rules=')) continue
    for (const match of arg.matchAll(/MAP\s+([^\s,*]+)\s/g)) names.add(match[1] ?? '')
  }
  return [...names]
}

/**
 * Replaces what the run treats as fixtures: `names` pass for public servers and their connection to this computer is let through; `rebinding` names look public but are
 * judged by their connection; `inside` names lead to this computer when they are looked up, which a resolver rule that rewrites the port cannot say.
 */
export async function nameFixtures (app: ElectronApplication, names: readonly string[], rebinding: readonly string[] = [], inside: readonly string[] = []): Promise<void> {
  await app.evaluate((_electron, [fixture, again, within]) => {
    const hook = (globalThis as unknown as { __orivonDevWebFetch?: WebFetchSeam }).__orivonDevWebFetch
    if (hook === undefined) throw new Error('the fixture seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    hook.fixtures([...(fixture as readonly string[])], [], [...(again as readonly string[])], [...(within as readonly string[])])
  }, [names, rebinding, inside] as const)
}

/** What the report states of the requests the hosted roads refused. */
export async function hostedRefusals (app: ElectronApplication): Promise<HostedRoadsReading> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevWebFetch?: WebFetchSeam }).__orivonDevWebFetch
    if (hook === undefined) throw new Error('the fixture seam is not in this build')
    return hook.hostedRoads()
  })
}
