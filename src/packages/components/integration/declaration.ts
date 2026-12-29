// What the components package declares: how the shelf lists it. The parts of what every Orivon is made of that core still describes as built-in rows are its members
// (`src/main/integrations/builtins/packages.ts`); it declares no integration of its own.

/** The package as the shelf lists it; the rows it holds are core's table (`src/main/integrations/builtins/packages.ts`). */
export const COMPONENTS_PACKAGE = {
  name: 'orivon.components',
  title: 'Orivon Components',
  summary: 'What every Orivon is made of: how it loads a site, its start pages, proxy and agent, and the codes sites ask for things with.'
} as const
