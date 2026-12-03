// The one door core uses to reach the extensions package: its name, the origin its files are said to come from, how its card reads and the extensions it
// carries, each as a declaration. Nothing else under src/packages/extensions/ is imported from outside it. Durable: plain data, no Electron.
export { EXTENSIONS_DECLARATIONS, EXTENSIONS_MARK, EXTENSIONS_NAME, EXTENSIONS_ORIGIN, EXTENSIONS_SUMMARY, EXTENSIONS_TITLE } from '../integration/declaration.js'
