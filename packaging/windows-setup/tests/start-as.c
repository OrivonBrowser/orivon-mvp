// Starts a program for the tests, with the rights a person's programs have ("person") or with this process's own ("same"), says its
// process id on a line, waits and ends with its exit code.   start-as.exe <person|same> "<program>" <arguments>
#include <windows.h>
#include <sddl.h>
#include <stdio.h>
#include <wchar.h>
#pragma comment(lib, "advapi32.lib")

static int fail(const wchar_t *what) { fwprintf(stderr, L"%s: error %lu\n", what, GetLastError()); return 99; }

int wmain(int count, wchar_t **words) {
  if (count < 3) return 98;
  wchar_t *line = wcsstr(GetCommandLineW(), words[1]) + wcslen(words[1]) + 1;
  while (*line == L' ') line++;
  STARTUPINFOW startup = { sizeof startup };
  PROCESS_INFORMATION started;
  HANDLE own, lower = NULL;
  if (wcscmp(words[1], L"person") == 0) {
    TOKEN_MANDATORY_LABEL label = { { NULL, SE_GROUP_INTEGRITY } };
    TOKEN_ELEVATION elevation;
    DWORD size;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &own)) return fail(L"token");
    if (!CreateRestrictedToken(own, LUA_TOKEN, 0, NULL, 0, NULL, 0, NULL, &lower)) return fail(L"restricted token");
    ConvertStringSidToSidW(L"S-1-16-8192", &label.Label.Sid);
    if (!SetTokenInformation(lower, TokenIntegrityLevel, &label, sizeof label + GetLengthSid(label.Label.Sid))) return fail(L"medium level");
    if (!GetTokenInformation(lower, TokenElevation, &elevation, sizeof elevation, &size) || elevation.TokenIsElevated) return fail(L"still elevated");
    if (!CreateProcessAsUserW(lower, words[2], line, NULL, NULL, FALSE, 0, NULL, NULL, &startup, &started)) return fail(L"start");
  } else if (!CreateProcessW(words[2], line, NULL, NULL, FALSE, 0, NULL, NULL, &startup, &started)) return fail(L"start");
  wprintf(L"%lu\n", started.dwProcessId);
  fflush(stdout);
  DWORD code = 97;
  WaitForSingleObject(started.hProcess, INFINITE);
  GetExitCodeProcess(started.hProcess, &code);
  return (int)code;
}
