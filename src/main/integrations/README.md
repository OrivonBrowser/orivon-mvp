# `src/main/integrations/`: this profile's registry of integrations, on disk and in memory

**What lives here.** The registry of one profile as the main process holds it: the rows of the built-ins and of the
integrations the person installed, the record of what they accepted for each installed one, and the one service that
checks, keeps and announces every change. The model, the changes and the record's type are in
[`src/integrations/`](../../integrations/); this directory adds the disk and the process.

| File | What it is |
|---|---|
| `stored-file.ts` | reads a JSON file of the stores as untrusted text; a file that cannot be used is copied beside itself as `<name>.corrupt` (`<name>.corrupt-<n>` when one is there, so an earlier copy is never overwritten, and a name a folder or a file that cannot be read stands at is passed over, and only a plain file named by the prefix and a stamp or a number, other than the file itself under another name, can be the copy) when a store reads it to keep it (the readers that only look never copy); the store then leaves the file as it is for the run, and one over the size limit is left alone; the log gives the name of a parse error and its position, never the text around it; `corruptCopiesOf` lists the copies beside a path, newest first; a file that was found unusable with no copy kept, or too large or unreadable, is blocked for the rest of the run (`isStoredFileBlocked`, `blockedStoredFiles`: it stays blocked, and a store that does not act on `kept` asks before it writes) and is noted for a report once, by its file name, in words that give the way out (restart; then move the file or its oldest copies away) and claim nothing of what a store writes; `copyBeside` keeps one copy of a file under a name the caller gives (a prefix, a stamp and an ending of its own, a number going before the ending when the name stood), leaves the file where it is and takes a copy of the same bytes that already stands as the copy; a copy is written under `<name>.partial` (which no name of a copy can be, so a stop leaves nothing counted or listed, and the next copy takes it away, one that cannot be taken away (a folder) being passed over like a taken name, which costs no write), flushed and read back, then given its name by a hard link (a rename onto a free name where the file system has none), and its folder flushed; a file system that numbers no file (inode 0) does not make a copy the file itself; only a file past `maxBytes`, which is what the stores keep unless the caller says more, is not copied; every copy is written to disk, its folder after it, and read back before it counts, and `copyOfUnusable` makes one now of a file found unusable (`noCopyCause` says why none can be made: the file is gone, over the size limit, a folder or a file that cannot be read, or the copy names used up; it counts the names exactly as `copyBeside` does, through the same name rule and the same test of a plain file that is not a link and not the file itself) without reading a file past the limit; the copies of a file found unusable are only `<name>.corrupt` and `<name>.corrupt-<number>`, so a name the person made (`.corrupt-mine`) is no copy and is never counted; `copyHolding` finds the copy that stands beside a file already, writing nothing, and `fsyncFolder` writes a folder's entries to disk after a rename |
| `entry-codec.ts` | how a built-in's choices and an installed row are written and read back; an installed row is rebuilt from its pinned declaration and must hash to the hash it carries |
| `registry-store.ts` | `integrations/builtins.json` and `integrations/installed.json`; a file there that cannot be used as a whole is copied and listed in `blockedFiles`, and `save` throws before it writes either file (`records` tells a change that would record something from one that would not); `readInstalledNamespacesBeforeReady` for the verifier's start, which keeps the namespace of each resolver row in any state (off and stopped ones too) and drops each row that is revoked, reserved or not routable |
| `unread-problems.ts` | the notes for `orivon://report` of what the kept rows cost the person: their count, an integration not added because of them, and a Delete that spared a site because of them |
| `unread-rows.ts` | what `installed.json` holds that this build does not understand: the rows it cannot read (a newer build wrote them, or a hand edit left them), the keys of a row it reads that it does not know, and the keys of the file it does not know, each as the file has it and written back in its place by every save; the sites, ids and principals the unread rows name count as held |
| `kept-list.ts` | the part of that the wallet's stores share (`keystore-file.ts`, `account-key-pins.ts`, `account-specific-grant.ts`) and the index of the shared libraries (`libraries/library-index.ts`, for its entries and its `inherited` list): over a list or an object of records, the items that are not read as written, the keys of a readable one that are not known, and the keys of the file, kept in place by every save; the kept items are never records of the store |
| `kept-stores.ts` | what the small stores add to `kept-list.ts`: a list nested in a member, a repeat dropped from a set, a record that replaces the unread member of its own key, the members of a record that this build cannot read, what a forget of a key takes out of a file (`withoutNamed`), the note a store makes to the report, and a store's log prefix; used by `releases-owed.ts`, `update-kept.ts`, `on-the-fly-choices.ts`, [`../verifier/load-choices.ts`](../verifier/load-choices.ts) and [`../verifier/code-partitions.ts`](../verifier/code-partitions.ts) |
| `grant-store.ts` | `integrations/grants.json`, the record of what the person accepted, by principal; a file that cannot be used as a whole is copied, read as empty and never written over (`blocked`); the records it cannot read are kept as the file has them and only hold (`unread-grants.ts`) |
| `blocked-lists.ts` | the words of a file of the registry that is there and cannot be used (`blockedWords`: which file, what stops, the two ways out), the card of each file with the cost of a new list (`blockedItem`), the fixed words of its report notes (`BLOCKED_SUMMARY`, `SET_ASIDE_SUMMARY`, `SET_ASIDE_FAILED_SUMMARY`, no path), `noteBlocked` and `noteSetAside`; a file Orivon has no copy of gets no new-list button, and its card says to quit Orivon and move the file by hand |
| `set-aside-list.ts` | "Start with a new list": checks the file's size and kind, makes a copy now when none holds its bytes, reads it back, renames the file to `<name>.set-aside-<time>` and writes the folder to disk; a file that cannot be copied stays where it is (`setAsideList`); `setAsideFilesIn` lists the files set aside, newest first, each with its copy |
| `new-list-desk.ts` | what the page may do about a blocked file, held for the run: the first press of "Start with a new list" that a second must follow within a minute and not within half a second of it (a second press alone, or a double press, moves nothing), the files moved and the files that cannot be copied |
| `unread-grants.ts` | what `grants.json` holds that this build does not understand, kept by the rules `unread-rows.ts` keeps `installed.json` by: the records it cannot read, the keys of a record it reads that it does not know, and the keys of the file; the sites, principals and bundle a kept record names |
| `held-principal.ts` | `holdsPrincipal`: whether an integration is held for a principal, installed here or named by a row or a grant record this build cannot read, which a site's own integration run on the fly asks; `keptByNamedRecord`: whether a record that names its site holds it, which a Delete's and Clear data's forgets of its code grants, Account use and choice ask |
| `registry-assembly.ts` | puts the files and the built-ins this build ships together at start-up, repairs what a hand-edited file would break, and reads a row of a stopped integration as off (`withStops`, which the service applies; the verifier's launch read does not, since an off row is mapped) |
| `integrations-service.ts` | `IntegrationsService`: the rows, `providersFor`, `onChange`, `seedBuiltIns`, `change`, `install`, `uninstall`, `setPrivateWindows` and the grant store |
| `page-rows.ts` | the rows of the registry as the Integrations section of Settings (`orivon://settings/integrations`) is sent them: each with its health, its place and why Orivon turned it off, if it did, and one record per group with its heading, the rows stored under other keys that serve it, whether it can go back to the built-in, and a `note` for the group of a link scheme a protocol now serves as an address |
| `account-words.ts` | `accountKeyWords`: where an installed Account keeps its keys, in a few words, from its descriptors; `page-rows.ts` sends it as the row's `note`, as a built-in states its own |
| `integrations-domain.ts` | what that section may ask (the domain answers the Settings page, so the whole Settings document can call it, and every field is checked again here): list, move, switch, make default, go back to the built-in, remove, add from a site, turn the mixing of Web3 Score providers on or off, and for one integration's page its detail, a provider of its own for a code, an optional grant, 'Allow in private windows' and a restart, the sheet that finds a source for a record type nobody gathers, and the rules for each payment type (`paymentRules`, `setPaymentRule`, over the settings in [`../payments/`](../payments/README.md); a private window sets none), and `reportProblem`, which notes a row that fails or that Orivon could not start and opens the report page at the note, in the window that asked (a row that works, is not there or was turned off opens nothing). Each field is checked here; the registry's refusals come back as a reason. A row Orivon turned off is not switched on or made the default, and a link scheme's default or way back also forgets the rows that only remembered a choice |
| `request-fields.ts` | the bounds on the text of a request and the guards that say a field is an id, a key, a type, a state, a place or a list of load-order rows, shared by `integrations-domain.ts` |
| `payment-rules-reply.ts` | `paymentRulesReply`, `setAsideRulesQuestion`: what the Payments list's `paymentRules` request answers (the rules, and where the file holds rules this version cannot read, only then where it does) and the double-press question asked before that file is set aside |
| `uses-facts.ts` | what an integration uses and who answers each use for it, worked out once for a row of the list (`page-rows.ts` sends it as the row's `uses`) and for the 'Uses from your browser' section of its page: the code as declared, whether the browser-wide order or the one integration the person named answers it (named only while the router would ask that row), whether anything answers it (a row that is on answers only while `serves` of Health says it works or starts), whether the row does without it because another family of its uses is answered whole, and the chosen row that is being passed over |
| `entry-detail.ts`, `entry-commands.ts` | the page of one integration, sent whole (who it is, what it provides and whether its install tests earn the badge, its health, grants, uses and who answers each, the sites that use it, its update and its private-windows answer, and the groups of each code it uses with their risk, and the metered groups it holds with the day's use), built from the rows, its record and the facts handed in; and the changes that page makes to its record, among them the daily budget of a metered group it holds and the switch of one group of a code (`setUseGroup`) |
| `use-groups.ts` | the groups of a code the entry lists (`groupRowsOf`: the module's words, the risk, whether the group is required, on, and a switch, which an install of the declaration must still be allowed to offer) and the one change to the broker (`useGroupSettings`): a group is added by granting that group alone and taken away by `revokePrincipal`, so the other groups of the code keep their rows, the budget the person set and what was used today |
| `detail-facts.ts`, `detail-deps.ts` | the browser's facts the detail reads (a code's title, the connection levels, the offering site's score, the codes sites hold, health, which nodes restart), and the wiring that takes them from the running subsystems |
| `integration-marks.ts` | the Web3 mark each row wears (`integrationMarkOf`, `integrationMarkFacts`, `withMarks`): the level the first provider that judged it gave, in that provider's look from its `marks.json`, or Web? with the reason; `list` carries it on every row of an integration's code, and a placeholder or a widget has none |
| `integration-verdicts.ts`, `start-integration-verdicts.ts` | what the Web3 Score providers say of each row: `judgementOf` answers at once from what they last settled (or why there is nothing) and starts the ask in the background, four at a time, announcing one redraw when answers change what a read gives; `identityOfEntry` says what a row is filed under (a built-in with no code of its own by its row id; an installed row, and a built-in that runs files the browser ships, by the pinned bundle and declaration id, so a shipped copy and an installed copy of the same bundle have one verdict; a library or extension by its file, data alone by its declaration's hash), `identityOfDeclared` the same for a declaration an install has yet to write, so the person is told its level before it is added; `readings` is the report's account of why a row has no verdict. `start-integration-verdicts.ts` builds it over the registry and the providers and fills the report's hook |
| `integrations-subsystem.ts` | creates the service, publishes it as `ctx.integrations` and registers the built-ins |
| `egress-grant.ts` | `egressReach`, `holdsEgress`, `egressReachKey`, `hostEgress`, `reachEndsHost`: whether an integration, installed or shipped, may use the browser's sockets now and how far (its type reaches the network, a row of it is on, and its record holds what carries the reach: the grant of the type for a network node, data gathering, a tunnel or a protocol that declares no `net`; the declared servers that are on for a protocol that does, even an empty list), read at every call, and whether a change of it ends a host that was started under the old one |
| `private-follow.ts` | `followProfile`, `writePrivateSource`, `readPrivateSource`: the record in a private session's folder of the profile its integrations were copied from, and the look at that profile every two seconds (two `stat` calls) that ends a copy, in memory and in one direction only, when the original is removed, switched off or no longer allowed in private windows, and ends a copy's USB grant when the original's ends; a source that cannot be read says nothing |
| `hid-grant.ts` | `hidPatternsOf` and the USB grant's state: the device filters an installed Account may use now (it is an Account, not stopped, and its record holds the `hid` grant switched on), read at every call |
| `builtins/` | the rows this build ships, one source for each feature (`network-nodes`, `name-resolution`, `engine`, the Orivon row of each group of name resolvers, `tunnels`, `loading`, `dashboard`, `catalogue`, `extensions`, `search`, `standards`, `scores`, `link-schemes`, the SQLite library from [`../libraries/`](../libraries/README.md), the built-in Account from [`../wallet/`](../wallet/README.md) `ai-agent`, the row of the AI agent that comes with the browser, which carries a principal, an origin and a declaration like an installed row and runs the files described in [`../builtin-agent/`](../builtin-agent/README.md), and `protocols`, the `web3://` row, which does the same with the files described in [`../builtin-web3/`](../builtin-web3/README.md)); `index.ts` lists them in `BUILTIN_SOURCES`, where a feature that ships a built-in appends one line, `marks.ts` says which bundled mark each row shows, by row id, and `packages.ts` says which package holds each row (a unit test fails for a row that no package holds, or two do) |
| `agent-switch.ts` | The one switch for AI agents, `ai.agent` in Settings, off by default: `seatAgentSwitch` reads it from the settings, `agentsOn` answers it for the host spec, the pool, the standards provider and the panel entry, and `onAgentSwitch` tells them when it changes. An install of an AI agent turns it on, and its question says so |
| `turned-off.ts` | `turnedOffReason` and `isTurnedOff`: whether Orivon itself turned a row off (the revocation list, or a test build's mark), asked by `agent-replace.ts` and by `orivon://integrations`, so both give the same answer |
| `agent-replace.ts` | Choosing an AI agent: `replaceQuestion` ('Replace your AI agent?' with the agent in use and the one that would take its place), `use` (the question for the row the person picked, then the swap; a refusal when the row is unknown, turned off, or the window private) and `offer` (the same question after an install that left an agent idle beside the one in use) |
| `protocol-replace.ts` | Choosing a protocol row for a scheme: `replaceQuestion` ('Open <scheme>:// addresses with <name>?', the same for a row the browser ships and one that was installed), `use` and `offer`, as `agent-replace.ts` does for agents, but one choice for each scheme; `takeLinksQuestion` ('Open <scheme>: links in the browser with <name>?') when an app holds the scheme's links now, asked before the row takes them |
| `scheme-holder.ts` | `readSystemApps`: asks the system which program opens each scheme, before the registry changes and never inside the change (a system that cannot say, or does not in time, counts as `an app on this computer`); `schemeHolder`: who opens the links of a scheme now, the app the person chose (with its site), the program the system hands them to, or the browser asking each time; `heldSchemes` filters a list of schemes to those someone holds. An install and an update add a protocol row for such a scheme idle |
| `replace-offer.ts` | `offerReplace`: asks about the Crypto, protocol and AI agent rows an install or an update added, once they are in the registry; a question that cannot be shown leaves them idle |
| `replace-uses.ts` | What a press on an AI agent row or a protocol row does on the Integrations page: the two replacers above, asked in the tab that pressed |
| `replace-uses-wiring.ts` | `replaceUsesFor`: the replacers above wired to the running browser, the question asked in the tab that pressed and the program that holds a scheme's links read from the system (`../os/system-link-apps.ts`) |
| `link-scheme-rows.ts` | What the rows of the `link-scheme` type mean: the app chosen for a scheme, choosing one, taking the choice back, and the installed integrations that declare a scheme. A `link-scheme` declaration installs as the site's own page (`page` hosting, no entry), as a candidate beside 'Ask each time'; `install-plan.ts` refuses one whose scheme a protocol serves as an address (`claimed-scheme`) |
| `migrate-score-provider.ts` | brings the Web3 Score provider an older settings file held into the registry at each start, and says when the key may leave the file |
| `migrate-load-order.ts` | brings the load order an older settings file held (`web3.loadOrder`, and `web3.ipfsSource` before it) into the registry's data-gathering rows at each start, and says when the key may leave the file |
| `seed-builtins.ts` | registers the sources at each start, and keeps the rows that mirror a setting or an extension level with it; the default search row is level with Settings both ways |
| `integration-problems.ts` | the failure of an integration as a problem to note (`integrationProblem`: fixed words that name a built-in and only the kind of an installed one, a code, and a detail for the log), and `IntegrationNotes`, the one note a failing row has however many surfaces show it: noted again once a minute, forgotten when the row works, and a report path only for an id it noted. The popup in [`../networks/`](../networks/README.md) and the Health view's `reportProblem` command share `integrationNotes` |
| `builtin-health.ts` | what each row reports about itself, from the switch in Settings, the node or tunnel, and the codes it uses (the uses of a family are alternatives: a facilitator that pays in either coin needs one coin whole); `serves` says whether a row can answer a use now; `listedHealthOf` is the same without the payments in progress, which is all a site that lists the integrations is told |
| `install-plan.ts` | `buildInstallPlan` (what installing a site's integrations would do, and why a declaration is refused, or the whole site: its address gives no package name, or another origin holds the name it declares) and `checkDeclaration` (the checks of one declaration, which use on the fly runs too) |
| `payment-checks.ts` | the install rules of a payment integration: the routes it declares are routes the browser can carry out, no code that reaches the person's keys or payments, and every code it uses is one its sibling defines |
| `install-refusals.ts` | the words and the code of every refusal an install makes |
| `package-names.ts` | which origin holds which package name: `package-names.json` keeps each origin's name, title and `package` block, and counts a record only while its origin holds a row, so removing the last integration frees the name; a file it cannot use makes it `usable` false and installs are refused (`package-names-unreadable`) |
| `packages.ts`, `package-commands.ts` | the rows grouped into packages, pure (a built-in is a line of `builtins/packages.ts`, an installed one the rows of one origin), and the `packages` and `package` requests of the domain with the vetted pictures, icons and score |
| `kept-words.ts`, `kept-bundle.ts` | what a person is told when a record this build cannot read holds a site's integrations or its files, and the way out; `keptBundleOf` and `movesKeptBundle` say whether a kept record holds the files of a site and whether a change would move them |
| `kept-rows.ts`, `kept-service.ts` | the kept rows of `installed.json` beside the records of `grants.json`: the copy of `installed.json` a set-aside keeps (`copyRowsAside`, `installed.set-aside-<time>.json`), the copies of both files listed together (`setAsideCopiesBeside`), the rows read as records (`asGrants`) and the sites of both stores as one list (`mergeKeptSites`); the service methods over the two stores (`keptMethods`: `keptHoldOf`, `keptSites`, `keptHoldsAlone`, `setAsideCopies`, `setAsideKept`) |
| `kept-grants.ts`, `kept-commands.ts`, `kept-set-aside.ts`, `kept-set-aside-deps.ts`, `kept-files.ts` | the sites the records of `grants.json` this build cannot read are kept for, what each names, and the copies of the file a set-aside made (`kept-grants.ts`); the fields of the page's snapshot about them and the reply to a set-aside (`kept-commands.ts`); the set-aside that also takes back what the records held, over injected stores (`kept-set-aside.ts`, wired to the shell in `kept-set-aside-deps.ts`); and which entries a kept record's files bear on (`kept-files.ts`) |
| `account-checks.ts` | the install rules of an Account: keys held here or on a device mean no uses, keys held elsewhere mean exactly one network transport, the same for every descriptor, and nothing else; an Account that lists USB devices holds every key on the device and has no uses |
| `planned-uses.ts`, `reach-checks.ts`, `reach-tables.ts` | the rows of the codes a declaration uses, whether a group only reads (`onlyReads`: the core's floors for an AI agent ask nothing of its section, and the reach table's verdict is that it puts nothing on a network), the reach-class refusals (`installReachRefusals` is the install question's, without an Account's transport use), and the tables they read (the reach class of each type, the verdict on each official function, the words of each group that sends data out, and which of those groups a site's grant question states too) |
| `wallet-code-checks.ts` | what an install holds a Crypto and an Address list to: the coins it can test (`walletCodeRefusals`), and `checkWalletCode`, which runs the vectors of `CRYPTO_RULES_0_1` and of the coin through the proxy the wallet uses over a test Account, and holds a list to the coin's keys and to the lists the build offers; one for any other coin is refused, and only a test build's install seam lets it in |
| `code-governance.ts`, `cycle-check.ts` | who may define a code and which codes a type may provide, and that a code whose definer Orivon turned off is not defined again while that row is installed; whether a declaration closes a cycle |
| `conformance-at-install.ts`, `provider-checks.ts` | the vectors of a module a declaration provides, run at install and only for the groups its codes cover (a node against the standards its own site defines in the same install as well as the browser's); `checkNameContracts`, which vets the contracts a name resolver declares (the static checks of `../../wallet/eth/name-call-check.ts`, then each contract's code and its proxy slots through the person's node); the check that a score provider answers in its format |
| `name-call-reads.ts`, `name-call-claims.ts`, `name-call-words.ts` | What `checkNameContracts` is made of. `readDeclared` asks the person's node, with the proven read the signing sheet uses, for each declared contract's code, the two ERC-1967 words at the block the code was read at and the declared implementation's code, under one deadline; an answer that was not proven, or not in time, is left out, which the check reads as unread and never as a match. The signing sheet (`../wallet/name-call-context.ts`) uses the pieces it is made of: `openReading` (one deadline, ended early by the call's own signal), `readContract` (which can keep an answer the light client did not prove and says it was not) and `callContract` (a view call at the newest block with the offchain lookup unfollowed). `installedClaims` and `claimsOf` are the contracts the installed integrations already declare, so a second integration cannot declare one. `declarationWhy`, `codeWhy`, `subjectOf` and `nameCallsRow` are the fixed words of a refusal and of the install question's row for the contracts |
| `scheme-conformance.ts` | `schemeConformance`, the `extraConformance` an install runs beside a module's vectors: a protocol row for a scheme Orivon has a file for (`../../standards/schemes/`) is held to that file's offline vectors through the way the row is reached, and one for no such scheme to its module alone |
| `component-checks.ts` | What an install proves of a component before anything is written: the module is the declared file, the glue beside it is jco's output that suspends the imports the host answers asynchronously, publishes every core module it compiles, and names no socket a type of this class is given |
| `node-hosting.ts` | `NodeHosting`: what the install asks of the host of a node or data source it has to test, a page or a component (start it over the files just pinned, call it through its channel, end it), and the standards its codes are read from. Electron-free; `../integration-host/node-hosting.ts` implements it |
| `item-checks.ts` | the checks of one declaration before the question: its provider answers, its feed parses, its search address works, its standard's module is the file declared and valid, its decoder passes its vectors, its page or component node, or page data source, passes the tests of its codes through a host of its own |
| `install-prompt.ts` | the one question of an install: a row for each grant and each use, the facts shown (the score, the tests that passed, the level of a node's content), and the answer read back (nothing is added unless Add to browser was pressed); when AI agents are off and the install adds one, the message says it turns them on. Every optional row starts on, except for an item that sets `readsStartOn` (`readsStartOnOf`: every AI agent, in its install question and in its update question, and the built-in agent's first question): there only a group that only reads starts on, and one that writes, spends, changes a name or publishes, or that the browser has no verdict on, starts off. Those questions say which rows start off and where to turn one on later in one fixed line (`READS_START_ON_WORDS`, added by `startsOffNote` when every integration of the question is one of these and a row of it starts off; the built-in agent's first question uses the same constant). An update question lists only what is new, so a group the person allowed before is not asked again and stays as they left it |
| `library-items.ts` | the two things a library declaration needs of an install: that the module it names is in the bundle, hashes to the declared hash and is WebAssembly (`checkLibrary`), and keeping it in the shared store once the bundle is pinned (`keepLibraries`). A library asks no question: it holds no grant and runs with its caller's |
| `uses-beside.ts` | `usesBesideStandards`: reads the standards the site defines in the same install as the browser's own for the uses of the install's integrations, so a use of a code its node defines is asked about group by group, is granted, and names the node of the install as the one that answers |
| `install-runner.ts`, `run-refusals.ts` | `createInstallRunner`: fetch, check, ask, then write in an order that can be taken back, and turn AI agents on after an agent is written; the words and codes of the refusals it adds to the plan's |
| `carried-extensions.ts` | the extensions a site declares (type `extension`): `installCarried` reads each `.crx` from the verified bundle and hands it, with the hash pinned and the carrier's judgement, to the extension subsystem, which asks its own question and keeps the record (no row, record or bundle pin under `<origin>#<id>` here: the extension's own `chrome-extension://` row is all there is); `createCarriedUpdates` is the standing look at them, after the publisher check |
| `integration-bundles.ts`, `bundle-folder.ts`, `bundle-retention.ts` | the loader over the store of the bundles integrations run from, one folder for each offering origin, and where that folder is; the tree a newer pin replaces is kept beside it while a record names its hash (`bundle-retention.ts` moves it aside and back), put back by `restore` and at each start by `settle`, and dropped by `prune` once none does |
| `icon-vetting.ts`, `installed-icons.ts`, `builtins/mark-digests.ts` | the icon an installed integration's declaration names: `vetIcon` reads the bytes of a file under the size the contract allows, sniffs its type by content, refuses a bitmap that declares more than 1024 pixels on a side and an SVG with anything active in it or that could take more work to draw than an icon needs (an element that draws its content again for each one that names it, or a picture that could load the file inside itself, a style sheet that names a shape, more than `MAX_FRAGMENT_REFERENCES` names of things in its own file), and answers a `data:` URL with the digest of what it checked; `takesBuiltInPlace` says whether that digest is a mark the build bundles (`mark-digests.ts`, which a unit test keeps level with the marks' folders) or the name draws as a built-in's, or holds the name of a service a mark stands for as a word, read by Unicode's table of lookalikes (`../../trust/confusables.ts`) after the words are cut at a trade mark sign or a raised letter, at a lower-case letter before a capital and beside a digit; `createInstalledIcons` reads the file from the files pinned for the offering site (`urlsFor`, for the page, kept by file and tree) or from the files just fetched (`fromFetched`, for the question), and gives the renderer that URL and nothing else |
| `remove-integration.ts` | `removeIntegration`: nothing may start the host from the first step to the last (`refuseStarts`, `allowStarts`); the host first, then the code grants, the grants on the code a standard defined, rows, record and the defined standard, then what its code kept in the IPFS node, and the bundle with the site's last integration |
| `releases-owed.ts` | the sites whose release (their libraries, the files they ran from) could not be finished, kept in `integrations/releases-owed.json` beside the registry, so the next start tries again (`createOwedList` keeps other lists of texts the same way, each with the longest entry its words allow, and says to a report when a full list gives up its oldest entry); a change is made in memory only once the file holds it, and says whether it did; a private window keeps it in memory; an entry it cannot read stays in the file as written and is never released, until an install adds a row for its site or the site is dropped; `holds` says whether a site is owed, read or not |
| `update-plan.ts`, `update-prompt.ts` | what the version a site's name leads to would do to the integrations installed from it (measured against the declaration the person accepted, with the install's refusals run again; an integration other than a library that the site no longer declares and that runs from its files refuses the update until it is removed), and the question 'Update <name>?' that lists only what is new under the name it belongs to |
| `update-apply.ts`, `update-pin.ts`, `update-kept.ts` | moves every installed integration of a site to the accepted version at once (check on the new files, a page integration tested over them pinned for the purpose, stop the hosts, standards, bundle, grants, records, rows last; a step that fails after the pin puts the earlier files back and starts the hosts again), the pin it makes and the way back from it, and the memory of 'Keep the old version' for that version of that site (`integrations/update-kept.json`; forgotten with the site's last integration, by Delete and by Clear data; a site whose version it cannot read stays in the file as written and asks as if it had none) |
| `integration-updates.ts`, `publisher-reader.ts` | the standing look at the sites integrations came from: the publisher against the baseline recorded at the add (stop, `review`; a read that cannot be proven pauses the site, so nothing is offered or moved), then the offered version (never in a private session, which only stops); `check`, `review`, `beforeInstall`; and the read of who publishes a site through the verifier (a `.eth` name's owner and key, or the IPNS key a DNS name's DNSLink names); each read of a `.eth` name's owner writes one log line in fixed words, which registry named it and how far up the name its entry was (never the name, the account or the key), so a report says which entry a publisher came from |
| `code-grant-plan.ts`, `item-run-checks.ts` | what the code-grant ledger is told about an integration's uses, and the checks each integration passes on its files before it is added or updated; both shared by the install and the update |
| `restore-standards.ts` | at each start, reads the standards of the installed integrations again from their bundle into the live registry |
| `install-entry-points.ts` | where an install starts: the typed address of 'Add from a site...' read as a site's origin, the one integration the popover adds, both refused first in a private window; the integrations a site added, which its Delete lists and removes when the person ticks them |
| `revocation-feed.ts`, `revocation-store.ts`, `bundled-revocations.ts` | the daily fetch of the revocation list through the function it is handed, the profile's copy of the newest list (`integrations/revocations.json`) and the time of the last answer, and the list the build carries (`resources/integrations/revocations.json`) |
| `revocation-subsystem.ts`, `revocation-test-seam.ts`, `revoked-standards.ts` | starts the fetch for a normal window (a private window starts none) with the address and schedule of the build, which a test build takes from `ORIVON_TEST_REVOCATIONS_URL`; takes the standards a list names out of the live registry |
| `third-party-tunnel-subsystem.ts` | the registry's side of the third-party tunnel: which installed tunnel integration is active, handed to the routes, and the check that lets `network.route.kind` be `integration` only while one is; a private window sees only the copies allowed there, and one held to Nym none |
| `turns.ts`, `integration-install.ts` | one queue for the installs and removals of a profile, and what the rest of the browser is given: `install`, `remove` and the entry points (`installFrom`, `addOne`) |
| `catalogue-feed-url.ts` | the address a feed at `ipfs://<cid>` is fetched at, since a request from the main process reaches no `ipfs:` handler |
| `catalogue-feeds.ts` | `createCatalogueFeeds`: the feed files of the catalogue rows, fetched by content identifier ahead of any need, kept as `integrations/feeds/<cid>.json`, and handed to the matcher; a file no row names any more is deleted |
| `catalogue-service.ts` | `createCatalogueService`: who provides a code, record type, namespace or type, matched on this computer, scored by the Web3 Score level of the matches and ranked; the object published as `ctx.catalogue` |
| `catalogue-sheet-source.ts` | the candidates a sheet lists for a need (a code, or a record type), and what choosing one does (the install question of that site) |
| `find-source-sheet.ts` | the sheet a 'Find one' on a 'no source yet' row of Loading opens: the sources the catalogues list for a record type as a pick-one list with 'Not now' last, or a notice when none is listed or the window is private |
| `catalogue-subsystem.ts`, `catalogue-test-hook.ts` | starts the feeds and the service, publishes `ctx.catalogue`, and the dev-only hook `__orivonDevCatalogue` the end-to-end specs read the cache and a card's 'Find one' through |
| `on-the-fly.ts` | `createOnTheFly`: the integrations a site marks `onTheFly` and runs for itself alone. What the sheet may offer (`offersFor`, only while the site has a page open and `checkDeclaration` passes), the remembered choice, the provider derived from it (`providersFor`, which hands a provider out only to the site's principal and its own on-the-fly integrations), the host's source and its checks before it starts (`prepare`), the end of a host with the site's last page or when its declaration is refused after it started (`recheck`, and the check on each call), and what Delete and Clear data forget. No Electron |
| `on-the-fly-choices.ts` | `createOnTheFlyChoices`: the remembered choices, by (origin, declaration id, declaration hash), in `integrations/on-the-fly.json`, or in memory only when the path is `null` (a private session); a choice it cannot read stays in the file as written and chooses nothing |
| `on-the-fly-sheet-source.ts` | The entry the missing-provider sheet lists first and selected, "Use the site's own <name>", and what choosing it does |
| `on-the-fly-subsystem.ts` | Publishes `ctx.onTheFly` over the loader, the broker, the standards, the host pool and the page tracker, holds the site's files in `integrations/on-the-fly-bundles/` (emptied at each start and quit), and hands the pool the source of an on-the-fly host |
| `protocol-on-the-fly.ts` | A site's protocol run for the pages it opens: `withProtocolScopes` (the door the router reads: a live scope's provider, listed for the verifier and `PROTOCOL_0_1` alone, and the scopes ended wherever the choices they stand on end), `createProtocolOffer` (the sheet behind a page's link to a scheme no row serves, the choice, the scope, and the new tab beside the site's), `protocolOfferQuestion` and `addToBrowserScheme`. No Electron |
| `protocol-scope-wiring.ts` | `installProtocolScopes`: hands `createProtocolOffer` the tab's sheet, the way a tab opens beside another and the end of a scope with the site's last page; ends a tab's scope as the tab leaves the scheme or closes; and answers a press of Add to browser with the install question |
| `wallet-code-checks.ts` (`onTheFlyWalletRefusals`), `on-the-fly.ts` (`runningOf`) | A Crypto may be marked `onTheFly` only for a coin its own standard defines and only if it uses the Account and nothing that reaches out; `runningOf` says which integration a site runs now and for which declaration, which the Account's door reads at every call |

**Tied to Electron?** Only `integrations-subsystem.ts`, `catalogue-subsystem.ts`, `on-the-fly-subsystem.ts`, `protocol-scope-wiring.ts` (the events of the tabs it watches) and `kept-set-aside-deps.ts`, which publish into or read off the subsystem context (the second also hands `net.fetch` to the feeds), and
`revocation-subsystem.ts`, which starts the fetch and reads the list through `netFetchJson`, the route Orivon's own requests take.
The rest is plain TypeScript over `node:fs` and runs under plain vitest; `integrations-domain.ts` takes the page bridge's types from
[`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) and nothing else of Electron.

**What it depends on.** [`src/integrations/`](../../integrations/) (the model, the changes, the record),
[`src/contracts/`](../../contracts/), [`src/broker/policy/`](../../broker/policy/) (principals, origins, the standard-code rules),
[`src/broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), the type of the payment rules settings in [`../payments/payment-rules-settings.ts`](../payments/payment-rules-settings.ts), and
[`src/loader/manifest/integrations.ts`](../../loader/manifest/integrations.ts) (the reader of a pinned declaration and its hash),
[`../builtin-web3/embedded.ts`](../builtin-web3/embedded.ts) and [`../builtin-agent/embedded.ts`](../builtin-agent/embedded.ts) (only the hash of the files the build pinned, which `builtins/protocols.ts` and `builtins/ai-agent.ts` give their rows so that a verdict is on the code that runs),
[`../browsing/favicon-format.ts`](../browsing/favicon-format.ts) (the sniff of an image's type and the `data:` URL of its bytes, which `icon-vetting.ts` shares with the tab strip's icons),
[`src/protocols/resolution/confusables.ts`](../../protocols/resolution/confusables.ts) (the skeleton an integration's name is compared by before its icon is drawn),
[`src/standards/official/`](../../standards/official/) (the modules a row is registered for), [`src/standards/record-types/`](../../standards/record-types/) (the record types Loading lists even when no source gathers one) and
[`src/protocols/resolution/load-order.ts`](../../protocols/resolution/load-order.ts) (the sources of the load order, under Loading in Integrations) with [`record-type-words.ts`](../../protocols/resolution/record-type-words.ts) beside it (the name of a record type), and [`src/protocols/builtin.ts`](../../protocols/builtin.ts) (the address a content identifier is served at), and [`src/protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts) (`publisher-reader.ts` reads an `ipns://` host as a key or a DNS name, and a DNSLink value as the key it names). It reads the
types of the nodes, the light client and Nym from [`../verifier/`](../verifier/), [`../route/`](../route/) and
[`../../protocols/local-node/`](../../protocols/local-node/), and nothing else of them; the built-in Account's row and its health type from [`../wallet/`](../wallet/) (`builtins.ts`, `wallet-health.ts`). An install tests a Crypto and an Address list through the wallet's proxy, so `wallet-code-checks.ts` also reads `../wallet/integration-crypto.ts` and `integration-address-list.ts`, and `../wallet/account-key-pins.ts` for whether an Account changed a key, and, from [`src/wallet/`](../../wallet/), the `eth` and `nostr` conformance and Cryptos, `key-list.ts`, `compatibility.ts`, `address-list.ts` and `sign-payloads/by-code.ts`; nothing else of it. The install plan reads the types of
[`src/loader/`](../../loader/) (the first-visit read of a manifest), [`src/shim/wasi-p2/`](../../shim/wasi-p2/) (`jco-output.ts` only: the glue's checks), the modules and the risk table of [`src/standards/`](../../standards/),
and the type of the score lookup in [`../consent/score-softening.ts`](../consent/score-softening.ts) and of the providers in
[`../standards/standard-router.ts`](../standards/standard-router.ts). An install also runs the loader (`fetchForInstall`, `installFetched`, over a store of its own),
the live registry in [`../standards/live-registry.ts`](../standards/live-registry.ts), the decoder runner in [`../standards/`](../standards/) and the two doors of
the broker that take an integration's principal; the question is asked through a function it is handed.
A protocol run for the pages its site opens reads the scope table in [`../verifier/protocol-scopes-store.ts`](../verifier/protocol-scopes-store.ts), puts its sheet in the tab through [`../shell/question/`](../shell/question/) and opens a tab beside another through [`../shell/scoped-links.ts`](../shell/scoped-links.ts) and the gate's `configureProtocolOffer` in [`../sessions/permission-gate.ts`](../sessions/permission-gate.ts).
The catalogue reads the verifier's fetch through [`../browsing/score-provider-client.ts`](../browsing/score-provider-client.ts) (`netFetchJson`, in `catalogue-subsystem.ts` only), the Web3 Score through `ctx.websiteScore`, and the sheet through [`../consent/missing-provider-wiring.ts`](../consent/missing-provider-wiring.ts).

**What it must never import.** `electron`, and anything that opens a connection or a window; `catalogue-subsystem.ts` is handed the fetch for the feeds and passes it down. `protocol-scope-wiring.ts` is the one other file here that reads `electron`, for the tabs' events, and asks its sheet through `../shell/question/`; the rest of the protocol offer is plain functions it is handed.

**Owner stream.** `shell`.

## Design notes

**Two files hold the rows, and a change writes both.** `builtins.json` holds what the person chose for each built-in (its
place, state, default and answer to 'Allow in private windows'); the built-in itself, with what it provides and uses,
comes from the browser at each start. `installed.json` holds the installed rows whole, with the declaration each was
accepted under. A built-in and an installed row share one order, so the order of a key is only right when both files
agree: every write saves the built-ins first, and a start puts a built-in that has a remembered choice where the choice
says. Without that, a built-in with no remembered place would land below an installed row the person put under it. A
choice for a built-in this build did not describe this time is kept, so a built-in that returns is where it was left.

**A name resolver's contracts are checked once, at install, and never write.** `checkNameContracts` runs inside `checkItem`, so an install and an update
make the same check, with the words of an add or of an update (`inUpdate`). It first calls the static checks of `src/wallet/eth/name-call-check.ts`
with the installed integrations' claims, then reads each contract through `readDeclared` and hands the answers to `checkCode`. Only the three
verdicts of `checkCode` matter: a match installs, a mismatch refuses the whole install with nothing written and nobody asked, and `unread`
installs the contract unchecked and logs one line, because a node that is down, still syncing or not proving must not stop a person from adding
a resolver. The install question shows the contracts either way, so an unchecked contract is never a hidden one. The check reads and never
writes: the claims it compares with come from the registry's rows, and a refusal leaves them as they were. A build with no node to ask passes
no `chain`, and every contract is installed unchecked in it. What is installed is the declaration the person saw: a later version that asks
for nothing more is not applied (`integrationWideningFrom`), so its contracts are not read until one that widens passes this check.

**An installed row is rebuilt, not trusted.** The files are the person's to edit. A row survives a read only when its
declaration reads as exactly one integration by the loader's own reader for pinned manifests, hashes to the hash the row
carries, and makes the principal and the id the row names; its name and scope come from the declaration and the key.
Anything else is dropped and counted in the log, never the whole file. A file that is not JSON, or is another
version, reads as empty and is copied to `<name>.corrupt` first, and is never written over: whether or not a copy could be made, the
store blocks writes for the run, so the first install or grant does not replace what a newer version of Orivon wrote (and reads whole) or what the
person could mend. `IntegrationsService.blockedFiles()` lists the files. While one is listed a change answers `list-unreadable` before anything moves
when it would record something in a file (`RegistryStore.records`: a built-in's place or switch, a row of a kept address); `wouldRefuse` says so without
making it, which a question that precedes a change asks first (the dashboard in use, a Crypto, a new-tab widget). A change that records nothing is held in
memory as it always is: a row of a loopback or plain-http address, an extension's row. A removal is refused up front, also when `grants.json` is the one, and
carries the words (`RemoveResult.words`), so a Delete tells it in its own sentence, with no Try again. An install of a kept address is refused at its plan,
before the question, with `blockedWords`. `releaseIfLast` and `releaseWithoutTurn` release nothing and forget nothing while any of the files is listed. While
`installed.json` is listed every site holds something unread and no principal can be told apart, so a Delete spares what it would forget. While
`builtins.json` is listed the built-ins run as the build ships them, and the words say so; a choice of a kind of link that cannot be recorded or taken back
is refused in them too (the Delete of a site chosen to open one says the choice stayed, Settings says it beside the switch, the "Always open in this
app" choice says it is not kept, and the Networks popup disables the IPFS switch with a note that points to Health). The page shows the words in a banner over every view but
Health, whose first card has them with a Report this problem button, the report note is made at the start and at each refusal, and the ways out are true:
the version that wrote the file reads it, and Health's "Start with a new list" (a second press, which main holds: `new-list-desk.ts`) moves the file to `<name>.set-aside-<time>` after making
or finding a copy of its bytes beside it and reading it back (`set-aside-list.ts`), so the next start finds none; a file Orivon cannot copy is not moved and Health says to quit and move it by hand.
A later start lists the files set aside, each with its copy. The stores are read once, so this run goes on as it
was and the card says that a restart is needed; "Show the file" opens the folder through the page's own IPC, which names the file and never a path. No
grant or choice is made "this time only" for these files: an answer that has to be recorded in one is refused, since an install held in memory would
leave a row for the next start with no record. A restart sets the file aside again without a second copy (a copy of the same bytes is not made twice), and
`settlePins` skips every site while the file is not read whole, so the keys pinned for an Account in it are not forgotten.

**A change is kept before it is announced.** `IntegrationsService` writes the files and only then swaps the rows and
tells the listeners, so a disk that refuses the change (`not-saved`) leaves the registry as it was. Whatever edit is
handed to `change`, the service refuses it when a built-in that was there is not there after: removal is the one thing a
built-in does not allow, whichever path asks (the domain command, a site's Delete, an uninstall, a revocation-list
entry, which turns it off at most).

**The list of Web3 Score providers has one writer, the registry.** `builtins/scores.ts` ships the official provider as a
row of the `web3-score` key, and `scoreSourcesOf` reads the rows that are on, in the person's order, as the providers
`../browsing/mixed-score-client.ts` asks; no setting names one. A profile whose settings file still holds the retired
`web3.scoreProvider` is read by `migrate-score-provider.ts` at each start: a custom address becomes the installed "Your
provider", the only one on and allowed in private windows, with the official provider installed and off (a custom
provider replaces the official one, never joins it), and an empty value turns the official one off. The key leaves the file
only when the row would be read back at the next start (`survivesRestart`): a provider on this computer, a plain-http
address and an `ipfs://` address with a path are held by the registry until the browser quits, so their key stays and
the row is rebuilt at each start.

**The load order is the registry's one list.** The rows of the `data-gathering` type are the order a name's content is loaded
in, across every record type: `builtins/loading.ts` describes the built-in rows with the place and the mode the recommended
order gives them, `loadOrderOf` reads the table back, and `applyLoadOrder` puts rows in modes and places. A record type no
built-in row gathers (`loadingGapsSource`) has a placeholder row in the list too, always Off and no source: it holds the place
of the type until a source of it is installed (a new profile starts with it before HTTPS and HTTP, a stored order gains it last, `withBuiltIns`), `loadOrderOf` leaves it out, and `pageList` sends it as a gap. The type counts its
`order` over all its rows (`ONE_LIST_TYPES` in `../../integrations/registry-model.ts`), so an edit of one record type's rows refills
the places that key held and `moveInList` is the one edit that takes a place among all of them. A profile whose settings file
still holds the retired `web3.loadOrder` is read by `migrate-load-order.ts` at each start: its modes and its order are
written to the rows (a leftover `web3.ipfsSource` reaches it as the order it meant, which the settings store works out), and the key
leaves the file only once the registry has kept the result. A private window never writes it.

**A row from a loopback or plain-http origin lives until the browser quits (T13c).** The registry holds it, the files
never get it, and its record is kept the same way.

**A private session is the same service over copies, writing nothing.** It reads the folder it was given (the built-in
choices copied with the preferences, and the installed rows, records and code grants `../launch/private-integrations.ts`
carried over for the integrations the person allowed), runs the built-ins whose own switch is on, and holds every change
in memory. It refuses what would make it another registry: `install`, `uninstall` and `setPrivateWindows` answer
`private-session`, and so does a `change` that adds or drops a row or touches the switch. The switch is the person's, set
in a normal window. An exclusive group whose active installed row was left out is served there by its idle built-in: the
copier (`../launch/private-integrations.ts`) names each such group in a `handBack` list beside the rows of the private copy's
`installed.json`, and the view reads it. A group the person left with nothing active is not named, so it has nothing active
there, as in a normal window; nor does a named group whose built-ins are all off. A group whose active built-in is kept out of
private windows by its own switch is handed back the same way, with no entry in the list, because the session holds that row.
A copy without the list hands nothing back for an installed row.

**The namespaces before Electron is ready.** `readInstalledNamespacesBeforeReady` reads `installed.json` synchronously, by the
same checks as the service, and answers the keys of the name-resolution rows in any state, off and stopped ones included, that pass `routableResolverRow`. It does not check them
against the namespace grammar or the reserved list: a caller that composes them into a command-line switch has to.

**A built-in is registered by the browser at each start, and its choices are the person's.** `describeBuiltins` lists
every row from `BUILTIN_SOURCES` and `seedBuiltIns` adds the ones that are not there, so a row keeps the order, state
and answer to 'Allow in private windows' the person gave it. A source is a pure function of `BuiltinEnv`. The row of uBlock Origin is described
whether or not the extension is installed, and is off while it is not. No row is ever removed: the service refuses an edit that drops a
built-in, whichever path asks, and a row that is not described at a start keeps its remembered choices.

**An integration's own provider for a code is a record, not a row.** The choice 'answer this code for this integration with that
row' is `providerOverrides` in the integration's record (`grants.json`), the field the router already reads for the caller, so
the page writes no new store and a removal takes it with the record. The choices offered are the rows that provide the code
and are on, the integration's own left out; the first is always 'the browser's choice', which stores nothing, so a later change
to the order of providers still reaches it. A change made in a private window lasts until that window closes and is never written.

**The badge is read from one predicate.** The page says 'Verified implementation' only when `isVerifiedImplementation` accepts
the record the install left (every vector that ran passed and at least one expected a value); a run that passed only refusals
shows its count without the badge, and a record without a run says 'Not checked'.

**A row that mirrors something else is read through, never written.** The tunnel is chosen in Settings
(`network.route.kind`), and that stays its one writer. The row of uBlock Origin is the extension's: its switch on the Integrations page is made
on the extension itself (`integrations-domain.ts`, through `builtInExtensionIdOf`), the row follows the extension's events, and turning it
on after the person removed the extension installs the extension again from the build's copy, so there is no second state to disagree. The load order is not mirrored: its rows are the registry's, written by the Loading view, the
Available networks switch and the migration of an earlier `web3.loadOrder` (`migrate-load-order.ts`). `mirrorBuiltins` puts the rows where those say, at start and at each change, and applies an edit
only when it would change a row. An installed tunnel the person made active is left alone. The extension's own switch,
not the registry file, is what 'enabled' means for uBlock Origin, because an extension loads before the file is written.

**Health is its own row's condition first, then what the row uses.** A node reads its switch in Settings before what the node
says, so 'Turned off in Settings' wins over a stale state. A use is unmet when no row that is on and works provides it; when
no row stands for the code at all, the router's answer decides. Health reads state and never calls a provider, so a cycle of uses cannot make it loop.
A row whose document refused the code it stands for, because the standard has gained a function since it was built, needs setup: the words name the
missing functions and the next row of the person's order for that code that is on and works (the node Orivon ships, unless the person ordered another first), since
calls for the code skip the provider; a row that lacks a function itself is never named as that answer, and a lack of one code does not touch the rows the integration has for
its other codes. A row that uses a code is not answered by another row of an integration that lacks a function of that code, whichever of its rows is looked at.
`standards/tests/official-functions.json` lists the functions of the official standards with the group of each and the groups each profile keeps, and its test fails on a function added,
taken out or moved to another group and on a profile that gained or lost a group, so a release records a standard that changed under the providers built before it.

**A call is judged by where its arguments go, not by its `effect`.** Every function of a network code has the effect
`network`, reads included, so the effect cannot tell a balance read from a name lookup. `reach-tables.ts` holds a verdict
for each function of each module Orivon ships: `free` (the arguments stay with the provider the person ordered), `sends` (a
read whose argument picks the party it reaches: a name lookup can be read at the name's own gateway, an IPFS or Swarm read
reaches peers the argument chooses; `LLM_0_1.respond` too, since the conversation it carries is all the caller holds and goes to a third party, and `WEB_FETCH_0_1.fetchText`, since the address names the website that receives it) and `writes` (a group in section `write`). A type that holds keys or addresses refuses
anything but `free`; another logic type is let in and the prompt names the channel. A function with no verdict is
unclassified and counts as sending data out (an AI agent's `NAMES_0_1` and `NAMES_0_2` lookups are the one narrowing: the browser asks the verifier host to follow no offchain lookup for them, so the name reaches only the Ethereum nodes and name resolvers the person ordered, and the verdict stays `sends` for the prompt), and a test over `src/standards/official/` fails on a function the table leaves out,
so a new official function is judged when it is added; a browser-only module (`PASSWORD_0_1`) is judged too, though no integration can use it. The Ethereum read group counts as `free` on one condition: the calls an
integration makes follow no off-chain lookup, which the channel that carries an integration's calls has to switch off (provisional
until that channel exists). `CHANNEL_WORDS` is what the install prompt says of a group that can carry data out; `SITE_CHANNEL_GROUPS` lists the groups whose words a site's
grant question (`../consent/code-grant-words.ts`) states beside the group as well, which is the page reader's `read` alone, since widening it changes the question of every
site that asks for a store of files, a name or the model.

**A code with no definition fails closed.** A type that has the network is refused a use of a code the browser holds no
definition of, as a type that holds keys is: what the code reaches is not known, and a standard offered in the same plan is
not in the registry until it is installed. A code grant to an integration principal has to re-run `reachRefusals` against the
live registry, since the plan's check ran before the definition existed.

**The plan is a read, and refusals are listed, not thrown.** `buildInstallPlan` writes nothing and answers a plan whose items each carry
their refusals, so a site that offers three integrations can be added in part. Only what stops the whole read (a private window, a site
that cannot be read, nothing offered, an integration the site does not offer) answers a refusal in place of a plan. The private-window
check is the first line, before the loader is asked for anything.

**An install is one question, and what it writes can be taken back.** The runner fetches the site's files into the bundle store, checks every
integration, asks, and only then writes: the bundle pin, the standard in the live registry, the code grants of each integration's principal, each
record, and the rows last as one change. A step that fails takes back the ones before it, newest first, and a bundle that was not there before is
released. An answer that is not 'Add to browser' writes nothing and leaves no file. The same declaration added again is skipped, a changed one is
refused ('declared differently'), and so is a second bundle for a site whose installed integrations run from one.

**Removal is fail-closed in its order.** The host ends and is waited for, the principal's code grants go, and only then the rows and the record, so a
failure part-way leaves an integration that is still listed and still ended, never one that is gone with its grants kept. What the principal's code kept in the
IPFS node is let go of after the row is unlisted and the grants are gone and before anything awaits again: until then a host can start on demand and pin, and
with the row gone none can. A node that cannot be asked is logged and does not stop the removal: the partitions are named anew either way, so the same
integration added again finds none of what it pinned. A standard that the integration
defined takes the grants on its code with it, on any principal and on every profile and lower minor of the code, before its row goes, so a disk that
refuses leaves the integration listed to be removed again; then it leaves the live registry, and the bundle goes with the site's last non-built-in
integration. Installs and removals share one queue, so a removal cannot run between the checks and the writes of an install.

**What an install does not yet cover.** A standard defined in the same install is not in the registry while the plan and the conformance of the
code it defines are judged. The code grants other principals hold on a standard that is removed go with it, but a standard that Orivon turned off keeps them, so that a newer list can turn it
back on: a new declaration of a code those grants cover (the same code, a lower or higher minor at MAJOR 1 or above, a profile) is refused ('revoked-code') while that row is installed and its definition is not in the live registry, and removing the row forgets the grants.

**An entry point only chooses which site to ask.** `installFrom` and `addOne` read the address or the id they are given, refuse a private
window before anything else, and hand the install a request; the plan, the checks, the one question and the writes are the
runner's, so every way in asks the same question. `installAddress` accepts a bare name or an http or https address and answers
the origin with a slash: anything else, a user name or a password, a blank or a control character is not an address. A person
who declines the question has done nothing wrong, so `installFrom` answers `ok` and nothing was added. `installedFrom` reads what an
origin added from the registry's rows, once for each integration, never a built-in and never the row that remembers an app chosen for
a kind of link, whatever the window; `providedBy` lists those a site's Delete offers (none in a private window, and no library, which
goes when no other row of its site is left and is named by `librariesOf`), with the principal each runs as, and `remove` takes away
the ones the person ticked. A removal whose node would not let go of what the integration kept still removes it and answers
`keptFilesRemain`. After any removal, a widget's included, `releaseIfLast` lets go of what a site keeps only while it has a row here once
none is left: its libraries, the files it ran from and the version the person kept the old one of, none of it forgotten while something stayed.
It answers `stays`, `released`, `stuck` (the site is on the list of releases owed, so it is asked again) or `unfinished` (it could not be
removed and the site is not on that list, so no start asks again), and the Delete asks it directly, which also
sweeps a site whose only install is a library. The service answers at once, without taking a turn, a site that keeps an integration (`stays`)
and a site that holds nothing here (no row but a built-in or a chosen-app row, and no folder of files, whether or not its pin can be read),
since an install that is asking its question holds the turn; a site that holds a library or the folder of its files waits its turn. The list
of releases owed (`releases-owed.ts`) holds a site from the moment `releaseIfLast` begins to remove anything, until the site was released or is
seen to keep an integration. A change to the list is made in memory only once the file holds it (a save is tried twice), and `add` and `drop`
answer whether it was, so the list a session sees is the list the next start reads. An install writes a site down too, but only when it is
about to pin files for a site that holds no row (a library kept alone is a row) and the rows were read whole; an entry that could not be saved
is none, and the files are pinned all the same, since the worst a lost entry leaves is a folder. It takes the entry back when its files are
taken back, and before it writes a row of the site: the entry is written again if that write is refused. An install of a site that is on the
list and cannot come off it is refused, whatever it adds: the start releases every library a listed site holds, so a row added beside the
entry would be read as a leftover for as long as the entry stays. So a Delete or a removal from the Integrations page whose release answered
`stuck` or was cut short, and an install that was cut short with its files pinned for a site that held no row, leave the site on the list,
and what a cut-short install leaves is a folder. `releaseLeftovers` asks `releaseIfLast` at the start for those sites only; a release queued
behind an install is made only if the site is still on the list when its turn comes, and a site that throws does not stop the others.
Nothing is ever released by what the registry holds: a library added alone from a site the person keeps offline looks like a leftover, and a
registry that did not load looks empty to every site. So the start does nothing for a site, and `releaseIfLast` removes nothing of it, whenever
its rows were not read whole (`IntegrationsService.loadedWholeFor`: the file could not be read, held no list of rows, or a row of it was
left out and not kept for another site, as the paragraph below says), and in a private window. In that case `releaseIfLast` answers `stuck`, and writes the site down for a start that reads the rows
whole, when the site holds libraries or files, and `stays` otherwise; it answers `unfinished` when the site could not be written down or there
is no list to write it on.
A Delete passes the libraries its question named (`known`), and a removal that is not part of a Delete the libraries the site held when it
was asked for (`libraryIdsOf`), since an install that held the turn first may have added another. That library belongs to the person and is
left: the site is taken off the list of releases owed before anything is removed, whether or not the rows were read whole, and is not
written down again, so a release that is cut short answers `unfinished`. So does a release made with no list of releases owed at all, since
nothing then asks again. A drop that cannot be saved answers `stuck` and leaves the site on the list; an install is refused while its
site cannot come off it, so no library added since is among what the next start then releases. One loss is left, so a library the person
added can still be released by a site that is owed a release: a row that cannot be read is not kept through a save made by a session that did
not read the rows whole, so the site then holds only its libraries. `extensionsCarriedFrom` (in `carried-extensions.ts`) does the same
for the extensions a site's declarations installed, which the extension registry knows by their install source.

**What `installed.json` holds that this build does not understand is kept as the file has it.** `RegistryStore.load` reads every item of the list
and keeps every object that does not hold as a row as the file wrote it (`unread-rows.ts` takes the text from the file, so numbers, escapes and key
order are not touched), however many and however large, bounded only by the size of the file a store reads; an item that is not an object and a
repeat of a readable row are logged and left out. The 1024 bounds the rows this build reads and writes, never the ones it keeps: a kept row does
not count against it, the install plan refuses what would not fit among the rows it writes (`too-many-rows`), and `apply` refuses a change that
would write more (`full`), since with a 1025th row the next start would read the newest 1024 and keep the oldest as a row that does not act. A file
that lists more than 1024 rows it can read is read for the last 1024 in the order it lists them, and the older ones are kept as the file has them and
never act (marked `past`); `grants.json` does the same with its records (`parseGrants`). The two files do not list in one order (rows by type and key,
records by when each principal was first granted), so over the cap they can keep different integrations as their newest: an add or an update of an id
that one of them holds past the cap is refused with words that say so (`entry-past-cap`), not as an entry this build cannot read. A site, and the files a record runs from, are told the same way: `holdsPastCapOrigin` and `bundleHoldFor` say whether only readable items past the cap hold them (`keptBundle`, `delete-spared-past-cap`). A row it reads keeps the keys it does not know, and the file keeps its own,
for as long as the row is the one they came with: a row written anew for the same id, by an install or an update, has none of them, and they come
back with the old row if a failed update puts it back (the newest 256 such sets are carried: the ones that left in the last save are the newest, whether the row was removed or written anew; `grants.json` does the same). Every save writes the readable rows and the kept ones in
one list, each kept row after the nearest row before it in the file that is still there, so a downgrade or a hand edit never costs the person a row
they cannot see. A newer build that reads the file takes the version 1 fields as the truth where its own keys disagree with them, since nothing marks
which build wrote last. What the kept rows cost the person reaches `orivon://report` as notes (`unread-problems.ts`): how many rows are kept because this build cannot read
them, apart from how many it can read and keeps past the 1024 (`grants.json` says the same of its records: `kept-grants` and `grants-past-cap`), an
integration not added because a kept row holds its id or because the registry is full, an update refused for the rows it would add
(`update-too-many-rows`) or because a row or record it would leave behind is kept (`entry-past-cap`, `update-unreadable-entry`), and a Delete that spared a site's libraries, files or wallet choices a kept row may own (noted
only when a step of the Delete ran and spared something).

**A release judges the rows of one site, not of the profile.** A kept row names the sites it mentions by its origin, the start of its id and the
principal it writes, and only a name that parses to an origin counts: a row none of whose names does (no origin, an id that gives none, or an origin
written in a spelling that parses to none) names no site, and may be anyone's, so it holds every site, for a release and for a Delete alike.
`IntegrationsService.loadedWholeFor(origin)` is true when every row was read, or when every item left out was kept and names a site and `origin` is not
one of them: a row kept for another site says nothing about this one. Its readers are `releaseWithoutTurn`, `oweBeforePin` and `releaseIfLast` in
`remove-integration.ts`, which answer `stays` or `stuck` instead of concluding something from a missing row, and `releaseLeftovers` in
`integration-install.ts`, which skips the owed sites it is false for. `holdsUnreadable(origin)` is true for the sites such a row mentions and for every
site while a row names none, so `releaseIfLast` and `releaseWithoutTurn` answer `stays` for them and leave the site's entry on the list of releases
owed; a start would never make a release of a site that holds one, so a Delete does not write the site down. `holdsUnreadableId` and `unreadPrincipalsOf`
name the ids (as written and with the origin spelled as the registry spells it) and the principals the kept rows give (the one the id gives and the
one the row writes), and `unreadPrincipalsOf` answers for a row that names no site as it does for every site: the install plan and the widget adder
refuse an id a kept row holds (`unreadable-entry`, and `update-unreadable-entry` for an update of an integration installed), the service refuses a change that would write one, an install whose page node tests pinned files
leaves them for a site that holds one (the kept row may be that site's own integration), the pin an install makes itself is still taken back by its
undo when none was held before, and a Delete spares the files and wallet choices of a principal a kept row names. For a site that holds a kept row a
Delete names no library (`librariesOf`) and lets go of no shared copy (`sharedLibrariesStep`), and when a row names no principal the wallet step
forgets the site's own choices and none of its integrations'. A file that cannot be read as a whole, or holds no list of rows, is copied to
`installed.json.corrupt` and left as it is (`blockedFiles`).

**What `grants.json` holds that this build does not understand is kept the same way, and only holds.** `GrantStore` reads the records that hold and
keeps every other object of the list as the file wrote it (`unread-grants.ts`, over the scan of the file's text and the placement `unread-rows.ts` makes
for installed.json), however many; a record it reads keeps the keys it does not know, and the file keeps its own, for as long as the record is the one they
came with (a record written anew, with another declaration or acceptance time, has none, and a record taken out of a write that is taken back is
written with them again). A file that holds no list of records is copied to `grants.json.corrupt` and left as it is (`blocked`). A kept record is never one of
`list()`, `get()` or `stopped()`, so nothing in this build is granted by it: the broker's checks of an integration read no record for its principal. It
holds instead. `IntegrationsService.holdsUnreadable(origin)` is true for the site its origin and its principal name, whether the record or an
installed.json row names it, so `releaseIfLast`, `releaseWithoutTurn` and the take-back of an install that pinned a site's files early leave that site's
files; `bundlesNamedBy` counts the bundle it says it runs from, so a newer pin shelves that tree instead of dropping it; `unreadPrincipalsOf` names the
integration principals the kept records give (and `unnamed` when one names a site and no principal), so a Delete spares their files and wallet choices;
`holdsUnreadableId` makes the install plan refuse an id a kept record holds (`unreadable-entry`). `GrantStore.put` and `putAll` refuse a record for a
principal that only a kept record names, so a second record is never written beside it; one read beside it in the file is replaced alone.
Wholeness is judged per site, as installed.json's is: `GrantStore.readWholeFor(origin)` is true when every record was read, or when every record left out
was kept as the file has it, names a site, and `origin` is not one of them; `IntegrationsService.loadedWholeFor` needs both files to say so. A kept record
counts against the 1024 records the file holds (`roomForRecords`; `roomForRows` is installed.json's alone): an install needs a record for each integration
beside its rows, a widget and an update that adds a key need rows and no record. A write that would pass the records is refused, so no number of records erases one. A site is not given a second set of files while a kept record names the first: an install or an update
that would move the pin to another tree than the one a kept record of the site runs from is refused (`unreadBundlesOf`). A site never runs on the fly an
integration a kept row or record names (`holdsPrincipal`), and a Delete or Clear data does not forget the code grants, Account use or choice of one that a record naming its
site holds (`keptByNamedRecord`, over `namedUnreadPrincipalsOf`); a kept record that names a site and no principal
holds every integration of that site, as a kept row does, one that names no site holds every site from running (`holdsUnreadable`, and `unreadPrincipalsOf` is `unnamed`), though a Delete or Clear data
forgets the Account use and choice of an integration only it holds (a kept row of `installed.json` that names no site is the same: `namedUnreadPrincipalsOf` leaves it out), and one whose principal is not the canonical text names no principal. A principal that only a kept
record names is held, not installed: the registry change that follows a start ends its host if one runs but drops no Account use and forgets no choice
(`keptPrincipal`). A kept record whose bundle hash cannot be read as text counts as naming the site's current pin, so an install or update of anything but a
library that would move the pin is refused. An update that needs the site's files while a kept record names a bundle is refused before any question
(`planUpdate`), and the entry's Updates section says where it stands (`IntegrationUpdates.heldBack`, and a report note `update-held-back`).
The person is told what holds a site and has a way out that works. The report hears of the kept records at the start, and of each site when the Health view lists it (`grants-kept`, one note however often). The Health view lists each site a kept record names (`GrantStore.keptSites`, the
words of `kept-words.ts`) with a button that sets its records aside after two presses; the site's Uses page says on each integration it brings that a
kept record holds it, which a site run on the fly logs once and notes once in the report (`on-the-fly-held`); the entry's Actions section warns before
Remove while a kept record holds the site's files and the entry runs from files of the site (`needsKeptFiles`: the files stay, adding the integration back is
refused while the site serves other files, and the warning names the way out; a library, a search or an address needs no files and gets no warning).
Setting aside is `IntegrationsService.setAsideKept(origin, around)`, run through `kept-set-aside.ts` (`setAsideKept(deps, origin, { release })`), and it takes back what
the records held as a removal does for an integration that goes. `GrantStore.setAsideKept` copies `grants.json` whole to `grants.set-aside-<time>.json` beside it
(written new, fsynced and read back), then writes the file without the records kept for that site; a record that names two sites is set aside for both, and each
card says so (`KeptSite.alsoFor`), and so does the Delete question of either site. A record that names no site is kept for no site: no site's card lists it, no Delete question counts it and
no site's set-aside takes it, and it holds every integration of every site from running for as long as it stays, so a site's set-aside never frees a principal it holds (`heldBesides`) and the
words of a site it alone holds say it stays until a version that can read it; it has a card of its own (below); a Delete of a site and Clear data forget the Account use and choice of the integrations it alone holds all the same, and so does the Delete's forget of their kept files and wallet connections (those steps read `namedUnreadPrincipalsOf`); a readable record that only stands past the cap is not one of these and is never set aside. The service works out `Freed` before the write: the principals the records name that no installed row and no other kept record
still holds, and for a record that names a site and no principal every integration of the site that something else has a trace of (an on-the-fly choice, an
Account-specific grant, a code grant the broker holds: `BrokerUseMethods.integrationPrincipals`, which lists every integration with a stored grants file, one that cannot be read included) and that nothing holds. A principal an Account record kept for the site names is the site's to free only when it is one of that site's own. `around.freeing` runs before the write and forgets their code grants and what their code stored; a throw there
removes the copy and sets nothing aside, leaving the records and the Account use and choice as they were; the code grants already taken back stay taken back, and the
integration asks again once something can read its record. `around.freed` runs in the same turn after the write and drops their
Account use, with the records of the Account file this build cannot read that name them (`forgetPrincipal`), and their on-the-fly choice, so an integration does not run for the site on the old grants and a reinstall inherits nothing. A copy or a write that
fails leaves the file as it was and no stray copy (the copy is written by `stored-file.ts`'s `writeCopy`); a private window sets nothing aside. With `release`, each site
the set-aside freed (the one asked, and every other whose integration a record named) is then let go of as after a removal, a refusal being written down on the list of
releases owed (`IntegrationInstall.oweRelease`); a Delete passes none, since its own steps do that. The report hears of each set-aside (`grants-set-aside`, a note for each site, numbered because a report names none) and of a
refusal (`grants-set-aside-failed`), and the Health view lists the copies afterwards (`setAsideCopies`, newest first, bounded), so a person can find and delete them. This is the only way a
kept record leaves the file. Only records that name a canonical site can be set aside; the kept rows of `installed.json` are set aside the same way, as the paragraph below says. A Delete lists
the records its site holds as one more row that starts ticked, and a ticked Delete sets them aside first (its step is the first of the plan, and tells in its own words a set-aside that went half way, with the rows set aside, and one a file of the registry refused, with the words of the blocked card); unticked, and Clear
data, spare a kept principal's Account use and its remembered choice as they spare its code grants. A Delete that cannot forget the wallet connections of an
integration it removed owes them to the next Delete of the site in the run (`web3site-data/README.md`); a debt across a restart is the wallet's. The words of a held-back
update stay while the plan for it cannot be made (the site did not answer), and show only while a kept record still holds the files.
Known limit: only the keys of the record itself are kept. A record's nested objects (a grant item, a use, the conformance run) are rebuilt from the fields
this build knows, so a key a newer build added inside one is lost at the first change of that record that is written.

**The payments stores keep what they cannot read.** The Boltz swaps file (`payments/swap-store.ts`), the file of payments in progress
(`payments/in-progress-model.ts`, `in-progress-store.ts`) and the payment rules file (`payments/payment-rules-store.ts`) read their lists with
`scanKept` and write them with `composeKept` ([`kept-list.ts`](kept-list.ts)): a record this build cannot read, a repeat of a readable id, and the keys of
the file it does not know stay in the file as it was written, in its place, through every save. No count drops one. A write that would pass the size the file
is read at is refused and says so in a report note. A file that starts with a byte order mark is read as the file it is, and is written without the mark. A kept
record never refunds, sends, retries or counts toward a budget. Taking out a record this build can read takes its repeats with it, so a restart does not bring
one back.

What counts as unreadable is decided by doubt, not by what was understood. A payment is read only when writing it again gives the very payment that was read, so
one with a member this build does not know at any depth (a key of a leg, the replacement a lockup holds) is kept whole and never resumed, and so is one that
writes a member twice anywhere inside it; the payments that are over, then those with work to do, then those with a refund due, give way in that order when the
file holds more than the build keeps, and one kept only for want of room is told as that. A record this build writes is one it reads back: a swap whose Account
name is longer than the build reads is written with the name cut at 120 characters, and a leg whose signed state would not be read at the next start is not
signed and sent. A deposit that spends from more addresses than a refund can be kept for (eight) is refused. A rule with a member this build does not know is
kept unread, as is a second rule of a kind; both break every route of their payment type (the opaque `unread` rule), and a rule of a type that holds one is
never replaced by a page's change unless the person answers a question main asks first (Replace or Keep; refused in a private window, where the rules are not
written).

A file that cannot be used as a whole is never gone on from empty, except when its bytes are no JSON at all. A file of another version or shape, past the size
or writing a member twice is copied beside itself (the shared copier's `<name>.corrupt`; the payments file and the swaps file as `<name>.unreadable-<time>`, one copy of the same bytes however many starts find it) and left where it is: the
store is blocked, begins nothing and writes nothing, a payments file and a swaps file say so in the Payments view with a button that sets the file aside, and a
refund that needs the swaps file waits (`waiting-swaps-file`) and signs nothing. Setting a file aside is the person's explicit choice: the popover asks for two
presses (main arms the button, ignores a press within half a second of the first, and disarms it after ten seconds or on a click away), a private window
cannot do it (its list offers no button), a press half made is dropped when the person leaves the list, and the rules page asks a question whose button takes two
presses. The file then moves to its copy (or takes the place of an identical one), the store starts empty, the Payments view lists the swaps file's copies and names the payments file's copy in the run that set it aside, the rules page lists the rules file's copies,
and the refund index counter is on disk the moment the file is set aside or goes away, starting past every index the file named and a long way past when no
counter in it could be read, or when the file was never read (a skipped index costs nothing). At start the counter also goes past every index a swaps copy beside the
file names (a copy past the size read or half written is passed over), so a swaps file deleted, or renamed to a name that starts with the copy prefix, while Orivon was closed gives no index out twice; a copy that cannot be read (a lock held by a scan or a sync client) is tried again before each index is handed out and counts as a file never seen until it reads (also when it is gone by then), so the counter goes a long way past once for each such copy, not at every index and not at a later start while the copy stays unreadable (its name is kept in `boltz-swaps.json.skipped`); a report note, `swaps-copy-unreadable`, says so once a run. No
build reads a `.unreadable-` or `.corrupt` copy where it stands, so no sentence promises that a version can: the copy can be mended by hand, or put back under the
file's name while Orivon is closed, after the file there now is has been renamed to a name no file there has yet, so that both are kept (the swaps file's new name starts with
`boltz-swaps.json.unreadable-`, so that it is listed as a copy, named on a payment that needs it and read for its indexes; the payments file's has no listing). A file blocked and neither readable nor copyable stays blocked for the run, also once mended (`isStoredFileBlocked`). A
file blocked says so once in a report note, `blocked` while it stays and `set-aside` after the person's choice (area payments, file `rules.json`). Bytes that are no JSON at all are copied and the
copy is read back before the store goes on with none (report notes `swaps-set-aside`, `in-progress-set-aside`, `rules-set-aside`); if the copy cannot be
made, the file is left as it is. A file that can be neither read nor copied is left as it is, blocks writes, and says so; the swaps file is read again once a
minute. A refund that waits on a swaps file it cannot read is not parked. A refund whose swap is not in a file that reads waits and names the copy of the file
when one is kept, and otherwise is shown as a swap this build cannot find, with nothing to ask again; a leg already broadcast or confirming whose swap record went
with a set-aside file is told as that, and names the copy. A refund key index a swap spent is never handed out again, whatever the file says.

A rule that is not read is not off. The rules store adds one opaque rule (kind `unread`) after the rules of a payment type that keeps one it cannot read or a
member of that type that holds no list, and to every type while the rules file is blocked (a file of another version or shape, past the size, writing a member
twice, or one that could not be copied) or has a member beside its rules. It breaks every route of its type, so the sheet lists each as breaking "a rule this
version cannot read", and a payment is made only by setting it aside once (the two presses of a red sheet). Routes are ranked by how many rules they break, and
the choice sets aside only what the route with the fewest broken needs, naming each rule on the sheet, so a rule that is read, such as never custodial, still
holds. A later leg of a payment that did not set it aside ends as `rule-broken`. A person cannot set the opaque rule, and the rules page says how many rules of
a type it cannot read, and offers to set a blocked file aside.

Each store notes how many records it keeps (code `kept-records`), and the Payments view names the records of the payments file by place and by the start of the
id they say they have, and a swap whose refund cannot run. Known limit, of this build: the person cannot remove a kept swap record or a kept rule from the
app, and removing a kept payment deletes it for every version; the files can be mended by hand.

**A kept row of `installed.json` is set aside behind the same service methods.** `RegistryStore.keptSites`, `keptNamingFor` and `heldBesides` read the
kept rows through `asGrants` (`kept-rows.ts`), which dresses a row as a record so `heldFor`, `keptSitesOf` and `heldBesides` are written once, and
`kept-service.ts` merges the two stores behind `keptHoldOf`, `keptSites`, `keptHoldsAlone`, `setAsideCopies` and `setAsideKept`: a site both files are kept
for is one card (`KeptSiteAll.rows` is the ones in `installed.json`), and its `stays` says whether something a set-aside leaves alone still holds the site.
A row that names no site is kept for no site, as a record is: no site's card lists it, no Delete question counts it, no site's set-aside takes it, and it keeps every site's `stays` true.

**The records and rows that name no site have a card of their own.** `keptHoldOf(null)` counts the records of `grants.json` and the rows of `installed.json` that name none, and the list
carries them as `keptNoSite` (`keptNoSiteWords`, `keptNoSiteConfirm`): the card says which of the two files hold them, that none of an integration a site offers runs while they are kept (they
could stand for any), and that a copy of each file is kept first. Its request is `setAsideNoSite`, never an origin, and it runs `setAsideKept(null)` (the stores take `null` as "the
items that name no site"): both files are copied before anything is taken back, the records and rows that name no site go and what names a site stays, and `Freed.everySite` frees every
integration something is recorded for (an on-the-fly choice, an Account grant, a record of the Account file this build cannot read, a code grant of the broker, which a row read as naming no site leaves as its only trace) at any site (`KeptSetAsideDeps.tracedSites`) that no
installed row, no kept record that names a site and no row of `installed.json` holds. Their grants, Account use and choice are taken back as a site's set-aside takes them, each site they
belong to is owed its release before the first write and let go of afterwards, and the report hears of it with the words of every set-aside. The libraries and pinned files of a site whose
last integration was removed while the records stood are not found by it: it frees what has a trace, and a Delete of the site mends the rest. The reads of the stores that decide whether a site's
files were read whole (`loadedWholeFor`) are not widened by the set-aside: a site is released by the next start when the run could not tell.
`RegistryStore.setAsideKept` copies `installed.json` whole to `installed.set-aside-<time>.json` (`copyRowsAside`, over `writeCopy`; written new, fsynced and read
back, and the one place the copier is chosen) before it writes the file without the rows kept for the site; the name does not begin with `installed.json`, so
the copy never makes the hashes it names count as in doubt for the libraries. A set-aside over both files runs the rows inside the write of the records: the
copy of `grants.json`, the copy of `installed.json`, the forget of the principals it frees (which may throw), the write of `installed.json`, and last the write of `grants.json`;
a failure of that last write puts the bytes of `installed.json` back (`undo`) and removes both copies, so a half set-aside never stands. When the bytes cannot be put back the rows
stay set aside with their copy, the reply says so (`half-set-aside`, with the name of the copy), the report hears of it (`grants-set-aside-half`), the release debt is kept, and the records
are as they were, so the same press finishes it; the Account use and choice of the integrations only the rows held, which no record that stays holds, are taken back at once, since that press takes the records alone. A file of the registry that cannot be used refuses a set-aside of a site with a kept row first (`list-unreadable`, with the words of the
blocked card), before a copy is made or anything is taken back. Nothing after the last write puts the rows back: a log that fails changes nothing about what was set aside. Before the
first write, a Delete or Health set-aside writes every site it frees down as owed its release (`IntegrationInstall.oweBeforeSetAside`, over `releases-owed.json`: the site asked about,
the sites of the other integrations the records named, and the sites of every principal freed) and takes each debt off again when nothing was set aside, or when the set-aside leaves the
site held by something this build cannot read or a file of the registry cannot be used, which owes nothing yet; a site left free stays owed, so the release that follows is paid by the
next start when it is cut short, also for the sites a Delete does not release itself. A Delete names the libraries of a site whose only trace is a kept
row once its set-aside frees the site (`librariesOf(..., setAside)`, `namedLibraries(..., setAside)`), and `LibraryStore.forgetSite` still drops only the site from
`usedBy`, so a shared copy another site uses stays.

**The wallet keeps what it cannot read the same way, and holds nothing by it.** The keystore (`wallet/keystore-file.ts`), the keys pinned for installed Accounts
(`wallet/account-key-pins.ts`) and the Account (specific) grants (`wallet/account-specific-grant.ts`) read through `kept-list.ts`: an account, a principal's pins,
a flag or a grant that is not read stays in its file as written, in its place, through every save, with the keys of a readable one and of the file that this build
does not know; a repeat of a key and what lies past a limit are kept the same way (the keystore reads the first 64 accounts, the pins the first 256 Accounts, the
grants the newest 2000). Of a key the file repeats, the item the limit would keep is the record: the first in the keystore, the newest in the grants. A kept account is never listed, opened or
signed with and its sealed bytes are copied, never decrypted or sealed again; a kept grant is never found by `get`, `ofOrigin` or `all`; a principal with a pin entry that cannot be read is held to no key
and is answered by none (`put` refuses, so the Account fails closed: the signer answers `needs-setup`, the log names the Account once and its row on the Integrations page needs setup, in words that say to
remove it and add it again, which is true: removing the Account forgets its entry, its keys and its flag). A kept item that this build cannot read counts against no limit: the file's size bounds it, and the keystore refuses
a change that would take its file past the size a start reads, since the next start would set the whole file aside. A kept item this build can read past a limit does count against it in the keystore, since a start
reads the first 64 and an account written beside it would be kept and not listed. A new account or grant whose id or principal and site a kept item that cannot be read names is refused for an account, so a
second is never written beside it; a grant the person gives for a principal and site replaces a record that names them and cannot be read. A kept item that can be read (a repeat, one past a limit) goes with
the record it repeats: removing a keystore account, taking a grant back, a Delete of a site and Clear data take it too, so it never comes back as a live record at the next start. The kept items that name what is taken
back go too, by their name: an Account (specific) record this build cannot read that names a principal and a site goes with a switch off, a Delete of the site, Clear data and a declaration that
changed, since it is a grant and not a key. An integration added to the browser ends the grants of its site's own copy that this build can read and leaves the records it cannot, since nothing the person chose took them back. A keystore record this build cannot read that names a removed account's id stays (no key is ever deleted unseen), and the question that asks to remove the account says so.
What names no principal and site stays through them. The keys pinned for an Account are forgotten at once when the person removes the Account (`createPinSettler` sees it leave the installed rows while the process runs);
an Account that is not installed and was not seen removed keeps its keys while anything about it is in doubt, one Account at a time: the rows of its site were not all read, a row this build cannot read names its site and
no Account, a row or a record this build cannot read names it, or a copy of `installed.json` or `grants.json` was set aside (`corruptCopiesOf`). The log says so, the wallet page says how many Accounts are kept so and how they go,
and a report notes it once while it is so (`account-keys-spared`). A flag of the pins file in a form this build cannot read that says which principal it is of goes with that principal. The identity seed (`keyring/seed-store.ts`) holds one seed
and no list: a file it cannot use is left in place, never moved or written over, and a seed sealed anew writes back the keys of the file it does not know, beside a seal they were not written with. The signing log
(`wallet/signing-log.ts`) is a retention, not a store of records: a rotation keeps the newest 10000 lines as bytes, so a line it cannot read is written as found and goes only when it is among the oldest. Nothing logs more
than how many were kept; each store also notes how many for a report, in fixed words. A whole file that cannot be used (another version, past the size it is read up to, not JSON) stays where it is, with a copy beside it, and nothing is written over it, in all three:
the keystore and the pins copy it once however many starts find it (`copyBeside`: `keystore.json.unreadable-<time>-<digits>`, `account-keys.json.unreadable-<time>`, a copy of the same bytes standing already
is the copy), and the grants copy it to `<name>.corrupt` (`<name>.corrupt-<n>` when one is there: a copy is never overwritten). The grants start empty and write the file anew only when its bytes are not JSON and their copy was read back (`startsEmpty`); every other cause leaves it as it is, and a grant given then holds for the run only. A forget of grants made while the file is so (a switch off, a Delete of a site, Clear data, the removal of the record that held an integration) is written down with its time in `integrations/account-specific-owed.json` (`wallet/account-specific-owed.ts`) and made at the first start that reads the file, taking only the grants given at or before that time (`givenAt`), and sparing an integration that stays (`keeps`); a start that starts over bytes that are not JSON drops the list, and one that finds no file keeps it for a readable file put back later (the time spares what was given since). A switch-off and a removal are never spared by `keeps`. A Delete and Clear data are told that it was written down, not that it was done. A file that cannot be copied or read at all is left as it is and noted for a report. The registry's own files (`installed.json`, `builtins.json`) are left the same way (`blockedFiles`).
A keystore left so creates and imports nothing until the person sets it aside from the wallet page (a double-press question that keeps the copy and names it, or the file under a name of its own when
no copy was made or the copy has gone); a pins file left so holds every Account to no key (their rows need setup, and say to open the Wallet page to set the file aside when it is of another form, or to restart
when it could not be read), in a private window too, where the copy it was given is read the same way and a file of the profile that exists but cannot be copied (a link, a folder, a file held open) is
given as a file no version reads, so the window trusts no key rather than the first one it is answered. The same double-press set-aside is the pins file's way out (a main-owned question that says every Account is then held to the first key it answers; refused in a private window). Known limit: a `changed` member of the pins file that is not
a list is not kept, and only the keys of a record itself are kept, not those nested in it.

**The small stores of the registry and the verifier keep what they cannot read the same way.** The releases owed (`releases-owed.ts`), the versions kept (`update-kept.ts`),
the choices to run on the fly (`on-the-fly-choices.ts`), where a site loads from (`../verifier/load-choices.ts`) and the code partitions (`../verifier/code-partitions.ts`)
read through `kept-list.ts` and `kept-stores.ts`: an entry or a member that is not read, one past the room the store has, and the keys of a record or of the file that
this build does not know stay in the file as written, in their place, through every save, so a downgrade or a hand edit never costs the person what they cannot see. A kept
item acts for nothing. An entry of the releases owed is never listed, so the start-up sweep (`releaseLeftovers`) neither releases it nor waits for it, and the sites
read beside it are released as they are; a kept version is never one `has` finds; a kept choice is never one of `ofSite`, `get` or `sites`, and a site with only such choices
has none; a kept load choice gives no source, no cross-check and no confirmed grant; a kept partition record is no generation, no keeper and no chunk to delete. A repeat of a
site or principal in a set is written once. What the store writes anew for the key of a kept member (a version kept for the same site, a generation for the same key, a
source chosen for a site whose entry held only members this build cannot read) replaces that member alone: the other members of the entry stay, and a choice the person
makes for a site (a source, a cross-check) is the latest word on that entry, so it drops the entry's members this build does not know. A write for a site whose whole member
this build cannot read, or that is past the room, is refused rather than made over it: `put`, `setFrom` and `setCrossCheck` answer false and the person is told, never acting
for the session in silence, and `confirmGrants` changes nothing. A store with a room keeps the newest at read and at write alike (the oldest is the one past it, and it stays in
the file, named, unread); the record the person just wrote is the one read after a restart.

**A forget of a key this build can read removes everything under that key.** Forgetting a site (`forget`, `drop`, Delete), a declaration (`forget(origin, id)`) or a
principal, and forgetting everything (`forgetAll`, Clear data), take out the readable entry, its repeats, the entries past the room and any member of the file whose key is
that site, readable or not (`withoutNamed`, in `kept-stores.ts`): the person asked for that site to be forgotten, so a choice kept for it never acts after a restart.
What names no key this build reads (an entry that is not an object, a key that is no site) stays. A release owed to a site is dropped when an install adds a row for that site
(`holds(origin)` says whether one is owed, the entry read or kept), and a site's entry for a version kept is dropped the same way. The clear of the code partitions empties its
file, members it does not know included, since the salt its keys were made with is replaced.

**The code partitions fail closed.** A generation this build cannot read, for the key of a principal's partition, stops code storage for that principal (`generationOf`
throws, `retire` never writes a lower number, a Delete reports that it could not finish): naming the partition from 0 would reuse the name a Delete retired. The file carries
`"version": 1`, and a file with none reads as 1; any other version, a file that is not a JSON object, or a container of the wrong kind stops code storage for every principal
(the file is copied beside itself as `<file>.corrupt` when it can be, and left as it is) until Clear data, which replaces the salt and the file.

A file that cannot be used as a whole is copied beside itself when it can be (`stored-file.ts` names the copies, and the copy is read back). Bytes that are not JSON at all start
the store empty, and the file is written over, once their copy is read back (`startsEmpty`; a byte order mark in front is no failure). Every other cause leaves the file as it is,
copy or no copy, because a build that can read it may find what this build cannot: a version or a form it does not read, a read error (a restart may mend it), a file past the size
read, and bytes whose copy could not be made or read back (the sixty-four copies it may make being used up). A file found so with no copy kept stays blocked for the run (`isStoredFileBlocked`): its store, opened again, writes nothing over it although a later read finds it fine, and a report is told once, in the words of the store (`ownNote`; the file layer's own note is for a store that tells none). While the file is left, every question is answered on the side of
doubt, never from an empty state: the releases owed list no site and say that every site is held (`holds` true, `drop` and `add` false, so an install of a site the file may list
is refused, and a start never releases what the person installed meanwhile); the versions kept last for the run only and the store says so; the choices to run on the fly and
the load choices refuse a new choice and tell the person (the missing-provider sheet and the site-info popover each show a notice), the load choices read every site as compared
across two sources and loading in the person's order, and each refuses a forget (`forget`, `forgetConfirmedGrants`, `forgetAll`) with an error, so a Delete and a clear end naming the
step; the forget is written down in a file beside the store (`choices-owed.ts`: `verifier/load-choices-owed.json` and `integrations/on-the-fly-owed.json`, where `*` is every site) and
made at the first load that reads the file, before any answer, the grants of the integrations a forgotten choice named being let go of then (`released`); a forget of everything that
succeeds empties the list. A choice carries no time, so a forget made again at a start could not tell it from what the forget was for: while a forget of a site's choices is on the list after a start made it (it was made and could not be taken off the list, or it could not be made), the store makes it once more before a choice for the site is kept and refuses the choice unless that finished it; while the list cannot be read, every choice is refused, since a forget may be owed to any site. What a start could not finish reaches a report (`owed-unpaid`, a count in fixed words), and so does an entry given up for the room of a list (`owed-evicted`: 500 entries, the oldest goes without being made). A forget that stopped for the file reaches Clear data as an error with `owed` true (`ForgetOwed`), which the page tells as written down, not as failed. A forget of everything that finds forgets still owed ends naming them (`STILL_OWED_WORDS`), so a clear is never told done while a debt stands, and a choice refused says its own reason (`UNPAID_REFUSES_CHOICES`, the missing-provider sheet's notice) and that the site's own integration will not run. The way out a refusal that lasts names is a restart and then both files, the store's and its list (`restartWords`, `filesOf`; moving the list alone brings back a choice that was deleted), and the report notes of an unfinished payment and of a list left as it is carry both names in their detail, while a list started over names only its own file. A clear of every site that leaves a forget owed or a list it cannot read throws `ForgetStuck`, which Clear data names by cause and way out (`loadChoicesStuck`, `onTheFlyStuck`). A start that starts over bytes that are not JSON once their copy is read back drops the list and says so in the log: there is nothing to take the
choices out of, and a choice made from then on is not one to take back at a later start. A start that finds no file keeps the list for a file put back: the first choice for a site an entry names makes that forget again, so a choice made in that run is never taken back. The service of the choices to run on the fly ends the hosts that run and takes back their grants whatever the store says. The code partitions never
start empty, whatever the cause, because a zero is a name a Delete retired.

While code storage is stopped, `hasKept` and `hasRead` answer true for every principal and `principalsOf` lists the origin alone, so the removal of a profile's storage and a
Delete end with an error and never report success having done nothing; an item of the `kept` or `read` list that this build cannot read puts the principal it names, or every
principal when it names none, in the same doubt. The forget a Delete owed while the store as a whole is stopped is written down in `verifier/code-forgets-owed.json`, a list kept as the
releases owed are, and made once, at the first start that can name partitions again and before any request is let through, so it never races a site's first keep of the run
(`createForgetsPayer`, `../verifier/code-files-forget.ts`, called by `afterOwed` of `kept-in-the-node.ts` in place of lifting the gate, for at most `OWED_PAY_MS`, the wait a request has at the gate;
what is not made by then stays owed and the log says the payer gave up): for every principal that the owed site has kept for, its
integrations included, whatever the stopped store could not list. A generation this build cannot read for one partition of one principal fails the Delete of that principal at that
partition (`PartitionUnnamed`), names the others anew and owes nothing, since no later start can name that partition. The debt of the removal of a profile's storage is the record that the site's storage is apart in that profile, which it leaves in place.
Clear data deletes both files, and a payer that is in the middle of a forget does not write the list again. A generation past the room is dropped at read as a retirement drops it at write, so its partition is named from 0 again; only a generation this build cannot read leaves a partition unnamed.

A forget of only the confirmations of a site (`forgetConfirmedGrants`) takes out the confirmations and the members of the entry named for grants, and no other member, so the
source and the cross-check stay; an entry past the room is split the same way, and one this build cannot read at all stays whole and the store says so. A write that makes the room
too small (the oldest release, version, generation, choice or site) takes out with the oldest the items the file kept under its name, so it is not live again after a restart. An entry a hand edit
left empty (`[]` or `{}`) holds no choice and refuses none.

**What a store keeps reaches orivon://report.** Each store notes, once per start and through the problems path (`../diagnostics/problem-hook.ts`), how many of its entries it
keeps because it cannot read it (`kept-records`) and how many because they are past the room or repeat another (`kept-over`), that it set a file aside and started over it (`set-aside`) or left it as it is
(`blocked`, with the cause: not JSON and no copy, a version or form, a read error, a file too large), that a version kept is not saved (`not-saved`) and that the confirmations of a site were not forgotten (`grants-kept`), in fixed words with a count and the file's name, never a
site's. The code partitions say `unusable`, `unread`, `too-large`, `other-version` or `generation-unread`. Each store logs under its own name (`[releases-owed]`, `[update-kept]`, `[on-the-fly-choices]`, `[load-choices]`, `[code-partitions]`). Known limit: only the keys
of a record or entry are kept, not what is nested in it; a `confirmedGrants` member of a load choice that is not a list is left as it is, and the person's confirmation for
that site is not recorded until it is cleared.

`passwords/vault-account.ts` loses nothing: it reads no file and writes none (`createVaultAccount` answers the four operations over `PasswordVault`; `answerOf :99` keeps the
well formed entries of one reply, never of a stored list), and the logins are `passwords/encrypted-vault.ts`'s. `integrations/catalogue-feeds.ts` is a cache of feeds named by
their content address and fetched again: a file that is not usable is replaced only by a fetched feed that parses (`:83`-`:94`), and `prune :101` removes the files no row declares,
so it holds no record of the person's.

**The index of the shared libraries is kept by the same rules.** `libraries/library-index.ts` reads `libraries/index.json` with `readStoredFile` and keeps, through `kept-list.ts`,
an entry it cannot read (a repeat of a hash, a number, a null and a list past the 256 copies included), the keys of an entry it can read that it does not know, the members of the
file it does not know and the elements of its `inherited` list it does not read, through every save. Only the entries it reads count against the 256 copies. A file that is not an index of
this version is copied beside itself and never written over, and the store then keeps nothing and sweeps nothing. The store removes a `<sha256>.wasm` it was not asked to remove only
when nothing is in doubt: a part of the index kept as written, a copy of the index set aside, no index, or a record of the integrations (`installed.json`, `grants.json` and their copies
set aside) that this build keeps as written or that holds a value that could encode a hash, each keeps the file, however many forms of a hash `libraries/hash-names.ts` reads. A deleted site
never removes a copy the list inherited, and a copy found not to hash to its name is marked unusable and never removed.
`libraries/README.md` has the rest.

**Stores under `src/main` that still erase what they cannot read on the next save.** Each is an open item; none is changed by the stores above.
The list is what was read, not every store: a store in neither this table nor the paragraphs before it was not read, and its absence says nothing about whether it
is safe. A store is named after the table as keeping what it cannot read only when its file was read for that.
`file:line` is where the item is dropped on load and where the file is written whole; "aside" says whether a file that cannot be read as a whole is
copied or renamed beside itself first.

| Store (record) | Dropped at / written at | What the next save would lose |
|---|---|---|
| `install/declined-apps.ts`, `local-files/local-file-apps.ts` (a declined site, a local file let in) | `:27`, `:28` / `:68`, `:65` | an entry that does not hold or lies past the cap (2000, 500); no copy |
| `downloads/download-store.ts` (a download) | `:36`, `:56` / `:96` | an entry of an unknown state, a repeat, one past 1000; no copy |
| `shortcuts/shortcut-store.ts`, `zoom/zoom-store.ts` (a changed chord, a zoom level) | `:44`, `:44` / `:74`, `:104` | an entry that does not hold or lies past the cap; no copy |
| `settings/settings-file.ts` (a setting) | `:61-63` / `settings-store.ts:175`, `settings-file.ts:151` | a key this build does not know, and a known key whose value this build rejects (`:62-63`). `forceSettingsFile` (`:151`) writes over an unusable file with no copy; the store copies one only to hold the tunnel on (`settings-store.ts:89`) |
| `verifier/floor-file.ts` (a floor) | `:140` / `:129` | a floor that does not hold; no copy |
| `browsing/bookmark-file.ts` (a bookmark or folder) | `:71`, `:55-65` / `bookmarks.ts:243` | a node of an unknown kind, and with a folder of one its whole subtree (`:55-65` drops the others); the parse still says `current` (`:113`), so `bookmarks.ts:235` makes no `.bak` and `:243` writes the tree without those nodes at the next change |
| `session-restore/session-store.ts` (a window) | `session-types.ts:116-122` / `:110` | a window that does not hold, and the file's other keys; no copy |
| `shell/intro-state.ts` (the intro's seen mark and last version) | `:41-48` / `:55` | a file that cannot be parsed or is not an object reads as empty and the next change writes it whole, with no copy; the keys of a file that parses are kept |
| `self-update/update-check-runner.ts` (the update notice's state) | `:33-45` / `:97` | the three keys it reads are kept, every other key of the file and a file that cannot be parsed are dropped at the next write; no copy |
| `extensions/side-panel-behavior-file.ts` (an extension's side panel behaviour) | `:15-22` / `:27` | a file that cannot be read is taken as the default behaviour, and the next write replaces it with the one key it writes; no copy |
| `consent/first-prompt-note.ts` (the first permission question was shown) | `:39-46` / `:32` | a file of another version, or that cannot be read, counts as not shown, and the next write replaces it; no copy |
| `os/install-default-browser-ask.ts` with `os/default-browser-ask.ts` (when the default-browser ask was last shown) | `default-browser-ask.ts:32-44` / `install-default-browser-ask.ts:140-141` | a state that does not hold reads as a first visit, and the next write replaces the file; no copy |
| `extensions/dnr/dnr-runner.ts` (the enabled rulesets) | `:93` / `:80` | the whole list when one id is not a text; no copy; whether a write follows a failed read is not checked |

Not read for this, so not known to be safe: `browsing/search-engine-store.ts`, `devices/hid-approvals.ts`, `flavour/first-run-flavour.ts`, `graphics/guard-file.ts`,
`newtab/featured-store.ts`, `route/route-store.ts`, `sessions/notification-decisions.ts`,
`side-panel/side-panel-store.ts`, `site-settings/site-settings-store.ts`, `launch/profile-store.ts` (`:207` writes three keys of a profile), `window-state/window-state-store.ts`,
`newtab/background-store.ts`, `extensions/extension-prefs-runner.ts` and `verifier/verifier-store.ts`; and the record-by-record handling of `extensions/registry-runner.ts` (its
whole-file failure is renamed aside, `:45`). `wallet/connections.ts`, `wallet/triage-store.ts` and `passwords/encrypted-vault.ts` set a file aside or copy what they
drop before they write (`wallet/connections.ts` writes nothing over a file it could neither read nor rename; both set the whole file aside when one record does not hold, so
the other records are not used until the person mends the copy), and `integrations/revocation-store.ts` and `integrations/private-follow.ts` write a fresh value, not what they read.

**A revoked row is off in the service, not only on the page.** `IntegrationsService` applies the list when it is created and
whenever `setRevocations` takes a newer one, and `apply` refuses any change that would leave a revoked row running as
`not-switchable`, so no caller (a page, an install, the domain command) can switch one on. The providers of the standards
registry and the router read `revocationOf`, so a row Orivon turned off is skipped even in the moment before a change reaches
it. `setRevocations` takes only a list issued after the one in force, so an older list cannot lift a revocation, and a private
session applies a later list in memory and writes nothing.

**A newer list also reaches the extensions a site carries.** `revocation-subsystem.ts` calls `ctx.extensions.turnOffRevoked()` when the
registry takes a list, as it takes the revoked standards out of the live registry: the rows are off in the service, and the
extension itself is switched off in `../extensions/` (`revoked-extensions.ts`).

**The test build asks fast, the ordinary build once a day.** `revocation-test-seam.ts` hands the feed a loopback address and a
schedule of a second when `ORIVON_TEST_REVOCATIONS_URL` names one, and nothing when it names none, so a test run starts no
fetch it did not set up. The variable is one of the markers `check:dev-grant-absent` looks for in an ordinary build.

**A catalogue feed is read ahead of any need, by content identifier, and matched here.** `catalogue-feeds.ts` fetches the file a catalogue row names a while after start and when the rows change, keeps it as `integrations/feeds/<cid>.json`, and a need is answered from those files, so nothing is asked of a publisher when a site needs something. A feed at an IPNS key, a web address or an ENS name is refused where a site offers the catalogue (`provider-checks.ts`) and again where the row is read, because each can say something else tomorrow. A private session keeps nothing on disk and has no rows. The sheet names a catalogue by the registry row's name, never the feed's own word for itself, so a feed cannot pass for another catalogue. `ctx.catalogue.findOne(code)` opens the same sheet for a code alone; a Health card's 'Find one' calls it. An entry at `ipfs://<cid>` is matched and not offered, because adding a site reads a manifest at an https origin. Design: [`catalogue-feed.md`](../../../docs/architecture/catalogue-feed.md).

**A stopped integration is off in the service, like a revoked one.** While an integration's record holds `stopped` (its site's
publisher changed, or none was recorded), `IntegrationsService.entries()` reads its rows as off, so the router, the registry's providers, the launch
of Background execution and the install of its host all skip it with no check of their own, and `builtin-health.ts` reports it as
needing the person's OK. Review clears the stop only with a proven read of the publisher taken at that moment, and the person's answer.
The baseline it is compared with is `publisher` in the record, written by `install-runner.ts` from `publisher-reader.ts` and by nothing else.
Unlike a revoked resolver, a stopped one keeps its namespace mapped to the verifier, as an off row does, so a name under it answers 'Nothing here' and never reaches DNS.

**An update moves the site's integrations together, and measures against what was accepted.** `update-plan.ts` compares each installed
integration's snapshot with the offered declaration (`integrationWideningFrom`), never with the site's pin. The question is asked outside
the queue of installs and removals; the press is applied inside it, after the plan is read again and found to be the same version
(`integration-updates.ts`). An install that needs files the installed integrations run another version of asks the same update first.
`update-apply.ts` fetches and checks the new files before anything stops or is written, and pins the bundle before the records move.
A publisher read that could not be proven is no answer either way: nothing is stopped, and no version is offered or moved until a proven read comes back, the way an add refuses one. A `.eth` name whose pointers no proving node checked is refused the same way, since its files would come from an answer nobody verified. A private session keeps the copy it started with, runs the publisher look and records a stop in memory, and offers nothing.
In this build an update that moves an integration which runs as a page is refused whole: its tests run through a host over the pinned bundle, and an update pins the new files only after its checks pass.

**A protocol run for a site's pages is one scope, claimed by the tab that opens it.** [`protocol-on-the-fly.ts`](protocol-on-the-fly.ts)'s `createProtocolOffer` opens the
scope with the tab the link was clicked in, so the scheme is claimed and its address can be served, then opens the address in a new tab beside it, which joins in
the turn it was made in, before its first request; only then does the clicked tab leave. The site's own page is therefore never what loads the scheme, and its last
page is what ends the scope (`pages.onceEmpty`), not the loading tab's. The offer asks once: the sheet is the ordinary on-the-fly choice (`choose`, kept in
`on-the-fly.json`), so the next visit asks nothing, and a second site that offers the same scheme while a scope holds it is told it is in use rather than given a
second answerer. The trust a row is held to lives in the registry; this file never reads who offers a row, so an on-the-fly row and an installed row of the same
declaration are held to the same rule.

**The router lists a scope's provider for one caller and one code, and nothing else.** `withProtocolScopes` answers `providersFor` itself only for the verifier
asking for `PROTOCOL_0_1`, where it lists the providers of the live scopes with the "a browser-wide provider answers it" rule turned off: every protocol row is one,
and each answers its own scheme only. Main picks the one the call's token names (`protocolProviderOf`), so the list is never the choice. Every other caller and
code gets what the inner service says.
