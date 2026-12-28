// The one grant an integration dashboard needs: reading the list of what is installed. Plain values, so the launch can ask whether a
// profile still holds it without importing the dashboard's commands.
export const INTEGRATION_LIST_CODE = 'INTEGRATION_LIST_0_1'
export const LIST_GROUP = 'read'

/** Whether stored code-grant rows include the list's one group. */
export function holdsListGrant (rows: readonly { readonly code: string, readonly group: string }[] | undefined): boolean {
  return rows?.some((row) => row.code === INTEGRATION_LIST_CODE && row.group === LIST_GROUP) === true
}
