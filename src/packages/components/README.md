# `src/packages/components/`: the components package

**What it is.** The part of what every Orivon is made of that is described as built-in rows and not written into a package of its own: the standards, the loaders of the web, the start pages, the proxy and the agent ([`../README.md`](../README.md) says what a package is). It declares no integration:
the shelf lists the package under `orivon.components` and its rows are core's table ([`../../main/integrations/builtins/packages.ts`](../../main/integrations/builtins/packages.ts)).

| Folder | What it is | Tied to Electron? |
|---|---|---|
| `integration/` | How the shelf lists the package: its name, title and summary | No: plain data |
| `main/index.ts` | The door: the shelf entry | No |

**What it may import.** Core's generic machinery (`../contracts/`, `../integrations/`) and its own files. **What it must never import.** Another package, and anything of core outside the generic machinery.
**What core must never import** of it: anything but `main/index.ts`.
