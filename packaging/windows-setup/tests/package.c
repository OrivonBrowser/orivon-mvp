// Stands in for Orivon's installer in the tests: writes down how it was started and ends with 7.
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <stdio.h>
int wmain(void) {
  wchar_t own[1024], folder[1024], mark[1100], moved[1100], out[1024], wait[16];
  GetModuleFileNameW(NULL, own, 1024);
  GetCurrentDirectoryW(1024, folder);
  swprintf_s(mark, 1100, L"%s:Zone.Identifier", own);
  swprintf_s(moved, 1100, L"%s.moved", own);
  if (!GetEnvironmentVariableW(L"SETUP_TEST_OUT", out, 1024)) wcscpy_s(out, 1024, L"C:\\setup-told.txt");   // started by another account
  // Who may write in the folder this file was put in.
  wchar_t holder[1024], *rights = L"unknown", *cut;
  PSECURITY_DESCRIPTOR security;
  wcscpy_s(holder, 1024, own);
  if ((cut = wcsrchr(holder, L'\\')) != NULL) *cut = 0;
  SECURITY_INFORMATION what = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
  if (GetNamedSecurityInfoW(holder, SE_FILE_OBJECT, what, NULL, NULL, NULL, NULL, &security) == ERROR_SUCCESS) {
    ConvertSecurityDescriptorToStringSecurityDescriptorW(security, SDDL_REVISION_1, what, &rights, NULL);
  }
  FILE *file;
  if (_wfopen_s(&file, out, L"w, ccs=UTF-8")) return 9;
  fwprintf(file, L"command=%s\nfolder=%s\nmarked=%d\nmovable=%d\nwritable=%d\nfolderRights=%s\n", GetCommandLineW(), folder,
           GetFileAttributesW(mark) != INVALID_FILE_ATTRIBUTES, MoveFileW(own, moved),
           CreateFileW(own, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL) != INVALID_HANDLE_VALUE, rights);
  fclose(file);
  if (GetEnvironmentVariableW(L"SETUP_TEST_WAIT", wait, 16)) Sleep((DWORD)_wtoi(wait));
  return 7;
}
