// HTTPS through Windows itself (WinHTTP): its certificates, its proxy settings, its newest protocol versions, so that
// a program that never changes keeps up with them.
#include "setup.h"
#include <winhttp.h>
#include <stdio.h>
#include <string.h>

#ifndef WINHTTP_OPTION_IPV6_FAST_FALLBACK
#define WINHTTP_OPTION_IPV6_FAST_FALLBACK 140
#endif

enum {
  RESOLVE_MS = 15000, CONNECT_MS = 15000, SEND_MS = 30000,
  ANSWER_MS = 60000,                     // a gateway may look for a file before its first byte
  SLOW_WINDOW_MS = 30000,                // how long a source is watched before it is called slow
  SLOW_BYTES = 30 * 100 * 1024,          // under 100 KB a second over that time
  CHUNK = 256 * 1024
};

static HINTERNET session;

BOOL http_open(void) {
  session = WinHttpOpen(L"Orivon-Setup/1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, NULL, NULL, 0);
  if (!session) session = WinHttpOpen(L"Orivon-Setup/1", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, NULL, NULL, 0);
  if (!session) { log_line("WinHTTP does not open: error %lu", GetLastError()); return FALSE; }
  WinHttpSetTimeouts(session, RESOLVE_MS, CONNECT_MS, SEND_MS, ANSWER_MS);
  BOOL yes = TRUE;
  WinHttpSetOption(session, WINHTTP_OPTION_IPV6_FAST_FALLBACK, &yes, sizeof yes);   // refused on an old Windows, which is fine
  return TRUE;
}

void http_close(void) {
  if (session) WinHttpCloseHandle(session);
  session = NULL;
}

// The request a cancel may close from the window's thread. Whoever takes it out of `g_progress` closes it.
static BOOL request_shared(HINTERNET request) {
  EnterCriticalSection(&g_progress.lock);
  BOOL go = !g_progress.cancelled;
  if (go) g_progress.request = request;
  LeaveCriticalSection(&g_progress.lock);
  return go;
}

static void request_close(HINTERNET request) {
  EnterCriticalSection(&g_progress.lock);
  BOOL ours = g_progress.request == request;
  if (ours) g_progress.request = NULL;
  LeaveCriticalSection(&g_progress.lock);
  if (ours) WinHttpCloseHandle(request);
}

void http_cancel(void) {
  EnterCriticalSection(&g_progress.lock);
  InterlockedExchange(&g_progress.cancelled, 1);
  HINTERNET request = g_progress.request;
  g_progress.request = NULL;
  LeaveCriticalSection(&g_progress.lock);
  if (request) WinHttpCloseHandle(request);
}

typedef struct { HINTERNET connection, request; DWORD status; } Answer;

static void answer_close(Answer *answer) {
  if (answer->request) request_close(answer->request);
  if (answer->connection) WinHttpCloseHandle(answer->connection);
  memset(answer, 0, sizeof *answer);
}

// A proxy that asks who is there is answered with the account signed in to Windows, never with a typed password.
static BOOL answer_proxy(HINTERNET request) {
  DWORD supported = 0, first = 0, target = 0;
  if (!WinHttpQueryAuthSchemes(request, &supported, &first, &target) || target != WINHTTP_AUTH_TARGET_PROXY) return FALSE;
  DWORD scheme = supported & WINHTTP_AUTH_SCHEME_NEGOTIATE ? WINHTTP_AUTH_SCHEME_NEGOTIATE
               : supported & WINHTTP_AUTH_SCHEME_NTLM ? WINHTTP_AUTH_SCHEME_NTLM : 0;
  return scheme != 0 && WinHttpSetCredentials(request, WINHTTP_AUTH_TARGET_PROXY, scheme, NULL, NULL, NULL);
}

static BOOL ask(const char *url, uint64_t from, Answer *answer) {
  wchar_t address[MAX_URL], host[256], path[MAX_URL], range[64];
  URL_COMPONENTS parts;
  memset(answer, 0, sizeof *answer);
  if (!session || !MultiByteToWideChar(CP_UTF8, 0, url, -1, address, COUNT(address))) return FALSE;
  memset(&parts, 0, sizeof parts);
  parts.dwStructSize = sizeof parts;
  parts.lpszHostName = host;
  parts.dwHostNameLength = COUNT(host);
  parts.lpszUrlPath = path;
  parts.dwUrlPathLength = COUNT(path);
  if (!WinHttpCrackUrl(address, 0, 0, &parts) || parts.nScheme != INTERNET_SCHEME_HTTPS) return FALSE;

  answer->connection = WinHttpConnect(session, host, parts.nPort, 0);
  HINTERNET request = answer->connection
    ? WinHttpOpenRequest(answer->connection, L"GET", path, NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE)
    : NULL;
  if (!request) { log_line("%s: error %lu", url, GetLastError()); answer_close(answer); return FALSE; }
  if (!request_shared(request)) { WinHttpCloseHandle(request); answer_close(answer); return FALSE; }
  answer->request = request;
  if (from > 0) {
    swprintf_s(range, COUNT(range), L"Range: bytes=%llu-", (unsigned long long)from);
    WinHttpAddRequestHeaders(request, range, (DWORD)-1, WINHTTP_ADDREQ_FLAG_ADD);
  }
  for (int attempt = 0; attempt < 4; attempt++) {
    DWORD size = sizeof answer->status;
    if (!WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
        !WinHttpReceiveResponse(request, NULL)) {
      DWORD error = GetLastError();
      if (error == ERROR_WINHTTP_RESEND_REQUEST) continue;
      log_line("%s: error %lu", url, error);
      break;
    }
    if (!WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX,
                             &answer->status, &size, WINHTTP_NO_HEADER_INDEX)) break;
    if (answer->status == HTTP_STATUS_PROXY_AUTH_REQ && attempt < 2 && answer_proxy(request)) continue;
    if (answer->status == 200 || answer->status == 206) return TRUE;
    log_line("%s: answered %lu", url, answer->status);
    break;
  }
  answer_close(answer);
  return FALSE;
}

BOOL http_get_small(const char *url, uint8_t *out, size_t capacity, size_t *length) {
  Answer answer;
  ULONGLONG started = GetTickCount64();
  *length = 0;
  if (!ask(url, 0, &answer)) return FALSE;
  BOOL ended = FALSE;
  while (!ended) {
    DWORD got = 0;
    if (*length == capacity) { log_line("%s: the answer is too long", url); break; }
    if (!WinHttpReadData(answer.request, out + *length, (DWORD)(capacity - *length), &got)) {
      log_line("%s: broke off, error %lu", url, GetLastError());
      break;
    }
    if (got == 0) ended = TRUE;
    *length += got;
    if (GetTickCount64() - started > 2 * ANSWER_MS) { log_line("%s: too slow", url); break; }
  }
  answer_close(&answer);
  return ended && !g_progress.cancelled;
}

// Where a 206 answer starts, from "Content-Range: bytes 100-199/200".
static BOOL starts_at(HINTERNET request, uint64_t expected) {
  wchar_t text[128];
  DWORD size = sizeof text;
  unsigned long long start;
  return WinHttpQueryHeaders(request, WINHTTP_QUERY_CONTENT_RANGE, WINHTTP_HEADER_NAME_BY_INDEX, text, &size, WINHTTP_NO_HEADER_INDEX) &&
         swscanf_s(text, L"bytes %llu-", &start) == 1 && start == expected;
}

// Adds to `file` from `*at` on, so that a download that broke off goes on where it stopped, at this source or the next.
GetResult http_get_into(const char *url, HANDLE file, uint64_t *at, uint64_t size, BOOL may_leave_when_slow) {
  static uint8_t buffer[CHUNK];
  Answer answer;
  LARGE_INTEGER place;
  GetResult result = GET_BROKEN;
  if (!ask(url, *at, &answer)) return g_progress.cancelled ? GET_CANCELLED : GET_BROKEN;
  if (answer.status == 200 || !starts_at(answer.request, *at)) {
    if (answer.status == 206) { log_line("%s: answered another part than asked", url); answer_close(&answer); return GET_BROKEN; }
    *at = 0;                             // the source sends the whole file, whatever was asked
  }
  place.QuadPart = (LONGLONG)*at;
  if (!SetFilePointerEx(file, place, NULL, FILE_BEGIN) || !SetEndOfFile(file)) { answer_close(&answer); return GET_BROKEN; }

  ULONGLONG window = GetTickCount64();
  uint64_t window_at = *at;
  for (;;) {
    DWORD got = 0, written = 0;
    if (!WinHttpReadData(answer.request, buffer, sizeof buffer, &got)) {
      if (!g_progress.cancelled) log_line("%s: broke off at %llu of %llu, error %lu", url, (unsigned long long)*at, (unsigned long long)size, GetLastError());
      break;
    }
    if (got == 0) { log_line("%s: ended at %llu of %llu", url, (unsigned long long)*at, (unsigned long long)size); break; }
    if (*at + got > size) { log_line("%s: sends more than %llu bytes", url, (unsigned long long)size); *at = 0; break; }
    if (!WriteFile(file, buffer, got, &written, NULL) || written != got) {
      DWORD error = GetLastError();
      log_line("the download cannot be written: error %lu", error);
      if (error == ERROR_DISK_FULL || error == ERROR_HANDLE_DISK_FULL || error == ERROR_DISK_QUOTA_EXCEEDED) result = GET_NO_SPACE;
      break;
    }
    *at += got;
    InterlockedExchange64(&g_progress.done, (LONG64)*at);
    if (*at == size) { result = GET_ENDED; break; }
    if (g_progress.cancelled) break;
    ULONGLONG now = GetTickCount64();
    if (now - window >= SLOW_WINDOW_MS) {
      if (may_leave_when_slow && *at - window_at < SLOW_BYTES) {
        log_line("%s: slow, %llu bytes in %llu s; trying the next source", url, (unsigned long long)(*at - window_at), (now - window) / 1000);
        break;
      }
      window = now;
      window_at = *at;
    }
  }
  answer_close(&answer);
  return g_progress.cancelled ? GET_CANCELLED : result;
}
