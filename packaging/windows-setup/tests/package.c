// Stands in for Orivon's installer in the tests: writes down how it was started and ends with 7.
#include <windows.h>
#include <stdio.h>
int wmain(void) {
  wchar_t own[1024], folder[1024], mark[1100], moved[1100], out[1024], wait[16];
  GetModuleFileNameW(NULL, own, 1024);
  GetCurrentDirectoryW(1024, folder);
  swprintf_s(mark, 1100, L"%s:Zone.Identifier", own);
  swprintf_s(moved, 1100, L"%s.moved", own);
  if (!GetEnvironmentVariableW(L"SETUP_TEST_OUT", out, 1024)) return 8;
  FILE *file;
  if (_wfopen_s(&file, out, L"w, ccs=UTF-8")) return 9;
  fwprintf(file, L"command=%s\nfolder=%s\nmarked=%d\nmovable=%d\nwritable=%d\n", GetCommandLineW(), folder,
           GetFileAttributesW(mark) != INVALID_FILE_ATTRIBUTES, MoveFileW(own, moved),
           CreateFileW(own, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL) != INVALID_HANDLE_VALUE);
  fclose(file);
  if (GetEnvironmentVariableW(L"SETUP_TEST_WAIT", wait, 16)) Sleep((DWORD)_wtoi(wait));
  return 7;
}
