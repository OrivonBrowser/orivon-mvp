# main/native

The programs an integration's declaration names (`capabilities.native`), started and held for its page host. Nothing here names a program, an integration or a package.

| File | What |
|---|---|
| `find-program.ts`, `executable-format.ts` | the file: looked for in the declared folders and the search path, judged at each start |
| `refuse-while.ts` | what stops a start: a file or a registry key that is there, or a folder with something in it |
| `command-line.ts` | what a connect asks, held to the declared commands |
| `child-env.ts`, `start-program.ts`, `process-kill.ts` | the environment, the start with no shell, the end of the whole process tree |
| `native-connection.ts` | a running program's lines, input and end |
| `native-door.ts` | what one host may do; the grant and the declaration are asked at each start and again when either moves |
| `work-folders.ts` | the private folder each program works in, and the sweep of those a crashed run left |
| `limits.ts` | every bound of this folder |
| `report.ts` | what a bug report states |

**May depend on:** `broker/` (errors, policy), `contracts/`. **Never imports:** Electron, `packages/`, any integration.

## Design notes

- Nothing inside Orivon's own data or the downloads folder is started, by the file it leads to: a website can put files there (`webFolders`). A folder the person picked for a site is not on that list, and the install question names the folders a declaration searches first.
- A program is judged by the file it leads to now, and started by that file's real path; nothing is remembered between starts, so a link moved since the last one is judged again.
- On Windows a declared folder is searched only when it is under the person's home or on a named drive, a search-path folder with no drive is skipped, and a link from this computer to a share is not followed. A declaration that names a share is refused.
- On Windows Node reports no owner and no access list, so a file there is judged by its header alone.
- A program that detaches a child into a group of its own escapes the end of the tree.
- The working folder is a fresh, empty, private one, removed once the program is gone, or at the next start when the browser crashed first. The sweep takes only folders of the name it gives, never through a link.
- One host runs at most `MAX_RUNNING` programs at once; one more is refused `limit`.
- At a quit the programs are ended beside the routers, with a grace of `QUIT_GRACE_MS`: a program runs in a group of its own, so one that is still there when the browser leaves is ended by nobody.
- `{user}` in a `refuseWhile` entry is the person's account name, for the places macOS keeps one person's managed settings. With no usable name the start is refused.
