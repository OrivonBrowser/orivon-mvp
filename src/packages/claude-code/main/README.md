# `src/packages/claude-code/main/`: the listing of the packet

`index.ts`, the one door core imports: `CLAUDE_CODE_PACKET`, the name the site is added from, the integration it declares and the publisher it is read against. The build's list holds it, and no start adds it: its integration runs a program, so the person adds it from the package's page.

The listing's one carry moves the file of the choices into the page when the person adds the package.

**Tied to Electron?** No: plain values. **Depends on** `../integration/declaration.ts`, `../carry-wire.ts` and the type of a listing. **Never imports** `electron` or another package.

**Owner stream.** `integrations`.
