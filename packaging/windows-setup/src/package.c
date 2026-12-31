// Downloads the package the signed list names, holds it against changes, checks it and starts it.
#include "setup.h"
#include <bcrypt.h>
#include <sddl.h>
#include <shellapi.h>
#include <shlobj.h>
#include <stdio.h>
#include <string.h>
#include <wchar.h>

enum {
  ROUNDS = 4,                            // times every source may fail in a row before the download is given up
  MOST_ROUNDS = 400,
  PATIENCE_MS = 5 * 60 * 1000,           // how long a lost connection is waited for: a computer that slept, another network
  SLOW_AFTER_MS = 30000,                 // when a source that works better is known of
  SLOW_AT_LAST_MS = 5 * 60 * 1000,       // when the others have only failed so far
  PROGRESS_BYTES = 1024 * 1024,          // a round that got this much further is no failure, on however poor a line
  SPARE_BYTES = 64 * 1024 * 1024,
  MAX_TAG_CHARS = 24
};

static wchar_t folder[MAX_PATH + 64], path[MAX_PATH + 64 + MAX_NAME_CHARS + MAX_TAG_CHARS + 1];
static HANDLE held = INVALID_HANDLE_VALUE;     // the checked package, open so that nothing can change it before it starts
static uint64_t kept;                          // bytes of the file at `path` that "Try again" goes on from
static uint8_t kept_of[32];                    // the SHA-256 of the package they belong to

static BOOL elevated(void) {
  HANDLE token;
  TOKEN_ELEVATION state = {0};
  DWORD size;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return FALSE;
  BOOL known = GetTokenInformation(token, TokenElevation, &state, sizeof state, &size);
  CloseHandle(token);
  return known && state.TokenIsElevated;
}

// Folders an earlier run could not remove, because the computer was switched off: gone after a day. Only files of this name are
// deleted, so that nobody can lead an administrator's run to another.
static void sweep(const wchar_t *base) {
  wchar_t pattern[MAX_PATH + 64], inside[MAX_PATH + 96], one[MAX_PATH + 400];
  WIN32_FIND_DATAW found, content;
  FILETIME now;
  GetSystemTimeAsFileTime(&now);
  ULONGLONG today = ((ULONGLONG)now.dwHighDateTime << 32) | now.dwLowDateTime;
  swprintf_s(pattern, COUNT(pattern), L"%sOrivon-Setup-*", base);
  HANDLE search = FindFirstFileW(pattern, &found);
  if (search == INVALID_HANDLE_VALUE) return;
  do {
    ULONGLONG made = ((ULONGLONG)found.ftLastWriteTime.dwHighDateTime << 32) | found.ftLastWriteTime.dwLowDateTime;
    size_t length = wcslen(found.cFileName);
    if (!(found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || (found.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        length != 29 || wcsspn(found.cFileName + 13, L"0123456789abcdef") != 16 || today < made + 864000000000ULL) continue;
    swprintf_s(inside, COUNT(inside), L"%s%s\\Orivon-Setup-*.exe", base, found.cFileName);
    HANDLE files = FindFirstFileW(inside, &content);
    if (files != INVALID_HANDLE_VALUE) {
      do {
        _snwprintf_s(one, COUNT(one), _TRUNCATE, L"%s%s\\%s", base, found.cFileName, content.cFileName);
        DeleteFileW(one);
      } while (FindNextFileW(files, &content));
      FindClose(files);
    }
    swprintf_s(inside, COUNT(inside), L"%s%s", base, found.cFileName);
    RemoveDirectoryW(inside);
  } while (FindNextFileW(search, &found));
  FindClose(search);
}

static BOOL make_folder_in(const wchar_t *base, SECURITY_ATTRIBUTES *attributes) {
  uint8_t random[8];
  for (int attempt = 0; attempt < 8; attempt++) {
    if (BCryptGenRandom(NULL, random, sizeof random, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) break;
    swprintf_s(folder, COUNT(folder), L"%sOrivon-Setup-%02x%02x%02x%02x%02x%02x%02x%02x", base, random[0], random[1], random[2],
               random[3], random[4], random[5], random[6], random[7]);
    if (CreateDirectoryW(folder, attributes)) return TRUE;
  }
  log_line("no folder can be made for the download: error %lu", GetLastError());
  folder[0] = 0;
  return FALSE;
}

// A new folder of our own. Started as administrator, it is one only administrators own and may write in, inside Windows' own
// temporary folder: in the person's, their other programs could put a file beside the package, or another folder in place
// of this one, and have it run with those rights.
static BOOL make_folder(void) {
  wchar_t base[MAX_PATH + 32];
  if (elevated()) {
    SECURITY_ATTRIBUTES attributes = { sizeof attributes, NULL, FALSE };
    DWORD n = GetWindowsDirectoryW(base, MAX_PATH);
    if (n == 0 || n > MAX_PATH) return FALSE;
    wcscat_s(base, COUNT(base), base[n - 1] == L'\\' ? L"Temp\\" : L"\\Temp\\");
    sweep(base);
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(L"O:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)", SDDL_REVISION_1,
                                                              &attributes.lpSecurityDescriptor, NULL)) return FALSE;
    BOOL made = make_folder_in(base, &attributes);
    LocalFree(attributes.lpSecurityDescriptor);
    return made;
  }
  // The temporary folder may be gone (a drive taken out, a remote session tidied up), and only its name is left.
  DWORD n = GetTempPathW(MAX_PATH + 1, base);
  if (n > 0 && n <= 150) {               // longer, and the file in it would pass the 260 letters many systems still end at
    CreateDirectoryW(base, NULL);
    sweep(base);
    if (make_folder_in(base, NULL)) return TRUE;
  }
  wchar_t *local = NULL;
  if (FAILED(SHGetKnownFolderPath(&FOLDERID_LocalAppData, KF_FLAG_CREATE, NULL, &local))) return FALSE;
  BOOL fits = wcslen(local) < MAX_PATH;
  if (fits) swprintf_s(base, COUNT(base), L"%s\\", local);
  CoTaskMemFree(local);
  if (!fits) return FALSE;
  sweep(base);
  return make_folder_in(base, NULL);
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
  kept = 0;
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

// An antivirus or a search index may be reading the file for a moment.
static HANDLE open_patiently(DWORD access, DWORD disposition, DWORD flags) {
  for (int attempt = 0;; attempt++) {
    HANDLE file = CreateFileW(path, access, FILE_SHARE_READ, NULL, disposition, flags, NULL);
    if (file != INVALID_HANDLE_VALUE || GetLastError() != ERROR_SHARING_VIOLATION || attempt == 60 || g_progress.cancelled) return file;
    Sleep(250);
  }
}

static BOOL taken_away(DWORD error) {
  return error == ERROR_VIRUS_INFECTED || error == ERROR_VIRUS_DELETED || error == ERROR_ACCESS_DENIED || error == ERROR_FILE_NOT_FOUND;
}

typedef enum { FILE_IS_RIGHT, FILE_IS_WRONG, FILE_IS_TAKEN } Check;

// Opens the finished file so that nobody can write, rename or delete it, then hashes it through that same handle.
static Check hold_and_check(const Release *release) {
  held = open_patiently(GENERIC_READ, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN);
  if (held == INVALID_HANDLE_VALUE) {
    DWORD error = GetLastError();
    log_line("the finished download cannot be opened: error %lu", error);
    return taken_away(error) || error == ERROR_SHARING_VIOLATION ? FILE_IS_TAKEN : FILE_IS_WRONG;
  }
  if (file_has_hash(held, release->sha256)) return FILE_IS_RIGHT;
  log_line("the download is not the file the signed list names");
  CloseHandle(held);
  held = INVALID_HANDLE_VALUE;
  return FILE_IS_WRONG;
}

typedef struct { BOOL bad, slow, failed; } SourceState;   // its file is wrong; it crawled; its last attempt gave nothing

Outcome package_download(const Release *release, uint64_t *needed) {
  ULARGE_INTEGER room;
  SourceState state[MAX_SOURCES] = {0};
  BOOL whole_only = FALSE;
  uint64_t at = 0;
  *needed = release->size + SPARE_BYTES;
  if (folder[0] && kept > 0 && kept < release->size && memcmp(kept_of, release->sha256, sizeof kept_of) == 0) {
    at = kept;
  } else {
    package_clean();
    if (!make_folder()) return OUTCOME_NO_FOLDER;
    wchar_t tag[MAX_TAG_CHARS + 1];
    own_tag(tag);
    int stem = (int)strlen(release->name) - 4;         // the list's reader holds every name to ".exe"
    swprintf_s(path, COUNT(path), L"%s\\%.*hs%s%s.exe", folder, stem, release->name, tag[0] ? L"." : L"", tag);
    memcpy(kept_of, release->sha256, sizeof kept_of);
  }
  if (GetDiskFreeSpaceExW(folder, &room, NULL, NULL) && room.QuadPart < *needed - at) {
    log_line("%llu bytes are free and %llu are needed", (unsigned long long)room.QuadPart, (unsigned long long)(*needed - at));
    return OUTCOME_NO_SPACE;
  }
  InterlockedExchange64(&g_progress.done, (LONG64)at);
  InterlockedExchange64(&g_progress.total, (LONG64)release->size);

  ULONGLONG progressed = GetTickCount64();
  for (int all = 0, idle = 0; all < MOST_ROUNDS; all++) {
    if (all > 0) http_newer();
    uint64_t round_from = at;
    BOOL any = FALSE, lost = FALSE;
    // The slow ones last; one found slow on the first pass is asked again on the second when nobody else helped.
    for (int pass = 0; pass < 2; pass++) {
      for (int i = 0; i < release->sources; i++) {
        if (state[i].bad || state[i].slow != (pass == 1)) continue;
        if (g_progress.cancelled) return OUTCOME_CANCELLED;
        any = TRUE;
        DWORD slow_after = 0;
        for (int j = 0; j < release->sources; j++) {
          if (j == i || state[j].bad) continue;
          if (!state[j].slow && !state[j].failed) slow_after = SLOW_AFTER_MS;
          else if (slow_after == 0) slow_after = SLOW_AT_LAST_MS;
        }
        if (whole_only) at = 0;
        uint64_t from = at;
        HANDLE file = open_patiently(GENERIC_WRITE, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL);
        if (file == INVALID_HANDLE_VALUE) {
          DWORD error = GetLastError();
          log_line("the download cannot be written: error %lu", error);
          return taken_away(error) ? OUTCOME_BLOCKED : OUTCOME_NO_FOLDER;
        }
        InterlockedExchange(&g_progress.stage, STAGE_DOWNLOADING);
        log_line("downloading from %s, at %llu", release->source[i], (unsigned long long)at);
        GetResult result = http_get_into(release->source[i], file, &at, release->size, slow_after);
        CloseHandle(file);
        kept = whole_only ? 0 : at;
        state[i].failed = (result == GET_LOST || result == GET_REFUSED) && at < from + PROGRESS_BYTES;
        if (result == GET_CANCELLED) return OUTCOME_CANCELLED;
        if (result == GET_NO_SPACE) return OUTCOME_NO_SPACE;
        if (result == GET_LOST) lost = TRUE;
        if (result == GET_SLOW) state[i].slow = TRUE;
        if (result != GET_ENDED) continue;
        InterlockedExchange(&g_progress.stage, STAGE_CHECKING);
        kept = 0;
        Check check = hold_and_check(release);
        if (check == FILE_IS_RIGHT) return OUTCOME_STARTED;
        if (check == FILE_IS_TAKEN) return OUTCOME_BLOCKED;
        // A file put together from two sources does not say which one is wrong; one from a single source does.
        if (from == 0) state[i].bad = TRUE;
        whole_only = TRUE;
        at = 0;
      }
    }
    if (!any) break;
    if (!whole_only && at >= round_from + PROGRESS_BYTES) {
      idle = 0;
      progressed = GetTickCount64();
    } else {
      idle++;
    }
    if (idle >= ROUNDS && (!lost || GetTickCount64() - progressed > PATIENCE_MS)) break;
    if (lost) InterlockedExchange(&g_progress.stage, STAGE_WAITING);
    for (int wait = 0; wait < 8 * (idle < 5 ? idle + 1 : 5) && !g_progress.cancelled; wait++) Sleep(250);
  }
  return g_progress.cancelled ? OUTCOME_CANCELLED : OUTCOME_NO_DOWNLOAD;
}

static Outcome refused(DWORD error) {
  log_line("the package does not start: error %lu", error);
  if (taken_away(error) || error == ERROR_ACCESS_DISABLED_BY_POLICY || error == ERROR_SYSTEM_INTEGRITY_POLICY_VIOLATION) return OUTCOME_BLOCKED;
  return error == ERROR_CANCELLED ? OUTCOME_CANCELLED : OUTCOME_NOT_STARTED;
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
    info.hwnd = g_progress.window;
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
