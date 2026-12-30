// Downloads the package the signed list names, holds it against changes, checks it and starts it.
#include "setup.h"
#include <bcrypt.h>
#include <sddl.h>
#include <shellapi.h>
#include <shlobj.h>
#include <stdio.h>
#include <string.h>
#include <wchar.h>

enum { ROUNDS = 4, SPARE_BYTES = 64 * 1024 * 1024, MAX_TAG_CHARS = 24 };

static wchar_t folder[MAX_PATH + 64], path[MAX_PATH + 64 + MAX_NAME_CHARS + MAX_TAG_CHARS + 1];
static HANDLE held = INVALID_HANDLE_VALUE;     // the checked package, open so that nothing can change it before it starts

static BOOL elevated(void) {
  HANDLE token;
  TOKEN_ELEVATION state = {0};
  DWORD size;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return FALSE;
  BOOL known = GetTokenInformation(token, TokenElevation, &state, sizeof state, &size);
  CloseHandle(token);
  return known && state.TokenIsElevated;
}

// A new folder of our own. Started as administrator, only administrators may write in it: the person's other programs
// could otherwise put a file beside the package and have it loaded with those rights.
static BOOL make_folder(void) {
  wchar_t base[MAX_PATH + 1];
  uint8_t random[8];
  DWORD n = GetTempPathW(COUNT(base), base);
  if (n == 0 || n >= COUNT(base)) return FALSE;
  SECURITY_ATTRIBUTES attributes = { sizeof attributes, NULL, FALSE }, *use = NULL;
  if (elevated()) {
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)", SDDL_REVISION_1,
                                                              &attributes.lpSecurityDescriptor, NULL)) return FALSE;
    use = &attributes;
  }
  BOOL made = FALSE;
  for (int attempt = 0; attempt < 8 && !made; attempt++) {
    if (BCryptGenRandom(NULL, random, sizeof random, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) break;
    swprintf_s(folder, COUNT(folder), L"%sOrivon-Setup-%02x%02x%02x%02x%02x%02x%02x%02x", base, random[0], random[1], random[2],
               random[3], random[4], random[5], random[6], random[7]);
    made = CreateDirectoryW(folder, use);
  }
  if (!made) { log_line("no folder can be made for the download: error %lu", GetLastError()); folder[0] = 0; }
  if (use) LocalFree(attributes.lpSecurityDescriptor);
  return made;
}

// The app this program's own file name asks for: "freetube" in "Orivon-Setup.freetube.exe", also as "Orivon-Setup.freetube (1).exe",
// the name a browser gives a second download. Empty for any other name. Orivon decides what the word means.
static void own_tag(wchar_t out[MAX_TAG_CHARS + 1]) {
  wchar_t own[1024];
  out[0] = 0;
  DWORD length = GetModuleFileNameW(NULL, own, COUNT(own));
  if (length < 5 || length >= COUNT(own) || _wcsicmp(own + length - 4, L".exe") != 0) return;
  wchar_t *end = own + length - 4;
  if (end[-1] == L')') {
    wchar_t *at = end - 1;
    while (at > own && at[-1] >= L'0' && at[-1] <= L'9') at--;
    if (at < end - 1 && at > own && at[-1] == L'(') end = at - 1;
    while (end > own && end[-1] == L' ') end--;
  }
  wchar_t *start = end;
  while (start > own && ((start[-1] >= L'a' && start[-1] <= L'z') || (start[-1] >= L'0' && start[-1] <= L'9'))) start--;
  size_t size = (size_t)(end - start);
  if (start == own || start[-1] != L'.' || size < 2 || size > MAX_TAG_CHARS) return;
  wmemcpy(out, start, size);
  out[size] = 0;
}

void package_clean(void) {
  if (held != INVALID_HANDLE_VALUE) CloseHandle(held);
  held = INVALID_HANDLE_VALUE;
  if (folder[0] == 0) return;
  // An antivirus may still be reading the file.
  for (int attempt = 0; attempt < 20; attempt++) {
    BOOL gone = path[0] == 0 || DeleteFileW(path) || GetLastError() == ERROR_FILE_NOT_FOUND || GetLastError() == ERROR_PATH_NOT_FOUND;
    if (gone && (RemoveDirectoryW(folder) || GetLastError() == ERROR_FILE_NOT_FOUND || GetLastError() == ERROR_PATH_NOT_FOUND)) break;
    Sleep(250);
  }
  folder[0] = path[0] = 0;
}

static BOOL file_has_hash(HANDLE file, const uint8_t expected[32]) {
  static uint8_t buffer[256 * 1024];
  BCRYPT_ALG_HANDLE algorithm = NULL;
  BCRYPT_HASH_HANDLE hash = NULL;
  uint8_t digest[32];
  LARGE_INTEGER start = {0};
  DWORD got;
  BOOL good = FALSE;
  if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, NULL, 0) == 0 &&
      BCryptCreateHash(algorithm, &hash, NULL, 0, NULL, 0, 0) == 0 && SetFilePointerEx(file, start, NULL, FILE_BEGIN)) {
    BOOL read;
    while ((read = ReadFile(file, buffer, sizeof buffer, &got, NULL)) && got > 0) {
      if (BCryptHashData(hash, buffer, got, 0) != 0) { read = FALSE; break; }
    }
    good = read && BCryptFinishHash(hash, digest, sizeof digest, 0) == 0 && memcmp(digest, expected, 32) == 0;
  }
  if (hash) BCryptDestroyHash(hash);
  if (algorithm) BCryptCloseAlgorithmProvider(algorithm, 0);
  return good;
}

// Opens the finished file so that nobody can write, rename or delete it, then hashes it through that same handle.
static BOOL hold_and_check(const Release *release) {
  for (int attempt = 0; attempt < 40; attempt++) {
    held = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL);
    if (held != INVALID_HANDLE_VALUE || GetLastError() != ERROR_SHARING_VIOLATION) break;
    Sleep(250);
  }
  if (held == INVALID_HANDLE_VALUE) { log_line("the finished download cannot be opened: error %lu", GetLastError()); return FALSE; }
  if (file_has_hash(held, release->sha256)) return TRUE;
  log_line("the download is not the file the signed list names");
  CloseHandle(held);
  held = INVALID_HANDLE_VALUE;
  return FALSE;
}

Outcome package_download(const Release *release, uint64_t *needed) {
  ULARGE_INTEGER room;
  BOOL bad[MAX_SOURCES] = {0}, whole_only = FALSE;
  uint64_t at = 0;
  *needed = release->size + SPARE_BYTES;
  if (!make_folder()) return OUTCOME_NO_FOLDER;
  if (GetDiskFreeSpaceExW(folder, &room, NULL, NULL) && room.QuadPart < *needed) {
    log_line("%llu bytes are free and %llu are needed", (unsigned long long)room.QuadPart, (unsigned long long)*needed);
    return OUTCOME_NO_SPACE;
  }
  wchar_t tag[MAX_TAG_CHARS + 1];
  own_tag(tag);
  int stem = (int)strlen(release->name) - 4;           // the list's reader holds every name to ".exe"
  swprintf_s(path, COUNT(path), L"%s\\%.*hs%s%s.exe", folder, stem, release->name, tag[0] ? L"." : L"", tag);
  InterlockedExchange64(&g_progress.done, 0);
  InterlockedExchange64(&g_progress.total, (LONG64)release->size);

  for (int round = 0; round < ROUNDS; round++) {
    for (int i = 0; i < release->sources; i++) {
      if (bad[i]) continue;
      if (g_progress.cancelled) return OUTCOME_CANCELLED;
      BOOL another = FALSE;
      for (int j = 0; j < release->sources; j++) if (j != i && !bad[j]) another = TRUE;
      if (whole_only) at = 0;
      uint64_t from = at;
      InterlockedExchange(&g_progress.stage, STAGE_DOWNLOADING);
      HANDLE file = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ, NULL, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
      if (file == INVALID_HANDLE_VALUE) {
        log_line("the download cannot be created: error %lu", GetLastError());
        return OUTCOME_NO_FOLDER;
      }
      log_line("downloading from %s, at %llu", release->source[i], (unsigned long long)at);
      GetResult result = http_get_into(release->source[i], file, &at, release->size, another && round == 0);
      CloseHandle(file);
      if (result == GET_CANCELLED) return OUTCOME_CANCELLED;
      if (result == GET_NO_SPACE) return OUTCOME_NO_SPACE;
      if (result != GET_ENDED) continue;
      InterlockedExchange(&g_progress.stage, STAGE_CHECKING);
      if (hold_and_check(release)) return OUTCOME_STARTED;
      // A file put together from two sources does not say which one is wrong; one from a single source does.
      if (from == 0) bad[i] = TRUE;
      whole_only = TRUE;
      at = 0;
    }
    for (int wait = 0; wait < 8 * (round + 1) && !g_progress.cancelled; wait++) Sleep(250);
  }
  return g_progress.cancelled ? OUTCOME_CANCELLED : OUTCOME_NO_DOWNLOAD;
}

static Outcome refused(DWORD error) {
  log_line("the package does not start: error %lu", error);
  switch (error) {
    case ERROR_VIRUS_INFECTED: case ERROR_VIRUS_DELETED: case ERROR_ACCESS_DENIED: case ERROR_FILE_NOT_FOUND:
    case ERROR_ACCESS_DISABLED_BY_POLICY: case ERROR_SYSTEM_INTEGRITY_POLICY_VIOLATION: return OUTCOME_BLOCKED;
    case ERROR_CANCELLED: return OUTCOME_CANCELLED;
    default: return OUTCOME_NOT_STARTED;
  }
}

Outcome package_start(const Release *release, const wchar_t *own_arguments, HANDLE *process) {
  static wchar_t command[COUNT(path) + MAX_TEXT + 32768];
  wchar_t listed[MAX_TEXT];
  wchar_t *home = NULL;
  STARTUPINFOW startup = { sizeof startup };
  PROCESS_INFORMATION started;
  *process = NULL;
  InterlockedExchange(&g_progress.stage, STAGE_STARTING);
  if (!MultiByteToWideChar(CP_UTF8, 0, release->arguments, -1, listed, COUNT(listed))) listed[0] = 0;
  // The person's own arguments come last: NSIS reads /D= to the end of the line.
  _snwprintf_s(command, COUNT(command), _TRUNCATE, L"\"%s\"%s%s%s%s", path, listed[0] ? L" " : L"", listed, own_arguments[0] ? L" " : L"", own_arguments);
  // Never our own folder as the current one: Orivon, started by the package, would keep it from being removed.
  if (FAILED(SHGetKnownFolderPath(&FOLDERID_Profile, 0, NULL, &home))) home = NULL;
  DWORD kind = home ? GetFileAttributesW(home) : INVALID_FILE_ATTRIBUTES;
  const wchar_t *where = kind != INVALID_FILE_ATTRIBUTES && (kind & FILE_ATTRIBUTE_DIRECTORY) ? home : NULL;
  log_line("starting %s", release->name);
  BOOL good = CreateProcessW(path, command, NULL, NULL, FALSE, 0, NULL, where, &startup, &started);
  DWORD error = good ? 0 : GetLastError();
  if (good) {
    CloseHandle(started.hThread);
    AllowSetForegroundWindow(started.dwProcessId);
    *process = started.hProcess;
  } else if (error == ERROR_ELEVATION_REQUIRED) {
    // A later package may ask for an administrator; only the shell can put that question.
    SHELLEXECUTEINFOW info = { sizeof info };
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    info.lpVerb = L"runas";
    info.lpFile = path;
    info.lpParameters = command + wcslen(path) + 2;
    info.lpDirectory = where;
    info.nShow = SW_SHOWNORMAL;
    good = ShellExecuteExW(&info);
    error = good ? 0 : GetLastError();
    *process = info.hProcess;
  }
  CoTaskMemFree(home);
  return good ? OUTCOME_STARTED : refused(error);
}
