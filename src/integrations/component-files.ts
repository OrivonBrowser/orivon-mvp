// Where the files of a component integration sit in its bundle. A component is a `.wasm` file a browser cannot instantiate, so jco's
// transpiled output sits beside it and is what runs: the module `logic/calc.wasm` has `logic/calc.p2/calc.js` and the core modules
// that glue loads in the same folder. These are plain string rules over a path, declared or canonical alike.

/** The folder jco's output sits in: `/logic/calc.wasm` has `/logic/calc.p2/`. */
export function outputFolderOf (modulePath: string): string {
  return `${modulePath.replace(/\.wasm$/, '')}.p2/`
}

/** The glue of the component: `/logic/calc.p2/calc.js`. */
export function gluePathOf (modulePath: string): string {
  const folder = outputFolderOf(modulePath)
  const name = folder.slice(folder.lastIndexOf('/', folder.length - 2) + 1, -'.p2/'.length)
  return `${folder}${name}.js`
}
