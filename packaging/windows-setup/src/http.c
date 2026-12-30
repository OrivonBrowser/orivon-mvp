// HTTPS through Windows itself (WinHTTP): its certificates, its proxy settings, its TLS versions, so that a program that
// never changes keeps up with them.
#include "setup.h"
#include <winhttp.h>
#include <stdio.h>
#include <string.h>
#include <wchar.h>

#ifndef WINHTTP_OPTION_IPV6_FAST_FALLBACK
#define WINHTTP_OPTION_IPV6_FAST_FALLBACK 140
#endif
#ifndef WINHTTP_OPTION_ENABLE_HTTP_PROTOCOL
#define WINHTTP_OPTION_ENABLE_HTTP_PROTOCOL 133
#endif

// How long to wait for a name, a connection, sending and the next bytes, in milliseconds.
typedef struct { int resolve, connect, send, receive; } Waits;
static const Waits BRIEF = { 5000, 5000, 5000, 10000 }, FOR_LIST = { 15000, 10000, 15000, 30000 },
                   FOR_PACKAGE = { 15000, 15000, 30000, 60000 };   // a gateway may look for a file before its first byte

enum {
  LIST_MS = 45000,                       // the longest one small file may take, however steadily it trickles
  SLOW_BYTES_PER_MS = 100,               // under 100 KB a second a source is slow
  CHUNK = 256 * 1024,
  MOST_PROXY_ANSWERS = 4, MOST_SENDS = 10
};

static HINTERNET session;

BOOL http_open(DWORD windows_build) {
  session = WinHttpOpen(L"Orivon-Setup/1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, NULL, NULL, 0);
  if (!session) session = WinHttpOpen(L"Orivon-Setup/1", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, NULL, NULL, 0);
  if (!session) { log_line("WinHTTP does not open: error %lu", GetLastError()); return FALSE; }
  BOOL yes = TRUE;
  WinHttpSetOption(session, WINHTTP_OPTION_IPV6_FAST_FALLBACK, &yes, sizeof yes);   // refused on an old Windows, which is fine
  // Before Windows 8.1 nothing newer than TLS 1.0 is offered unasked. Orivon does not run there, but the list says so.
  DWORD tls = WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
  if (windows_build < 9600) WinHttpSetOption(session, WINHTTP_OPTION_SECURE_PROTOCOLS, &tls, sizeof tls);
  return TRUE;
}

// Later attempts also offer HTTP/2, for the day a server takes nothing older. A Windows that does not know it refuses the
// option and goes on as before.
void http_newer(void) {
  DWORD http2 = 1;
  if (session) WinHttpSetOption(session, WINHTTP_OPTION_ENABLE_HTTP_PROTOCOL, &http2, sizeof http2);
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
  answer->request = answer->connection = NULL;
}

// A proxy that asks who is there is answered with the account signed in to Windows, never with a typed password.
static BOOL answer_proxy(HINTERNET request) {
  DWORD supported = 0, first = 0, target = 0;
  if (!WinHttpQueryAuthSchemes(request, &supported, &first, &target) || target != WINHTTP_AUTH_TARGET_PROXY) return FALSE;
  DWORD scheme = supported & WINHTTP_AUTH_SCHEME_NEGOTIATE ? WINHTTP_AUTH_SCHEME_NEGOTIATE
               : supported & WINHTTP_AUTH_SCHEME_NTLM ? WINHTTP_AUTH_SCHEME_NTLM : 0;
  return scheme != 0 && WinHttpSetCredentials(request, WINHTTP_AUTH_TARGET_PROXY, scheme, NULL, NULL, NULL);
}

// Sends the request and waits for the head of the answer: GET_ENDED when it is 200 or 206.
static GetResult ask(const char *url, uint64_t from, const Waits *waits, Answer *answer) {
  wchar_t address[MAX_URL], host[256], path[2 * MAX_URL], extra[MAX_URL], range[64];
  URL_COMPONENTS parts;
  memset(answer, 0, sizeof *answer);
  if (!session || !MultiByteToWideChar(CP_UTF8, 0, url, -1, address, COUNT(address))) return GET_REFUSED;
  memset(&parts, 0, sizeof parts);
  parts.dwStructSize = sizeof parts;
  parts.lpszHostName = host;
  parts.dwHostNameLength = COUNT(host);
  parts.lpszUrlPath = path;
  parts.dwUrlPathLength = MAX_URL;
  parts.lpszExtraInfo = extra;
  parts.dwExtraInfoLength = COUNT(extra);
  if (!WinHttpCrackUrl(address, 0, 0, &parts) || parts.nScheme != INTERNET_SCHEME_HTTPS) return GET_REFUSED;
  wcscat_s(path, COUNT(path), extra);

  answer->connection = WinHttpConnect(session, host, parts.nPort, 0);
  HINTERNET request = answer->connection
    ? WinHttpOpenRequest(answer->connection, L"GET", path, NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE)
    : NULL;
  if (!request) { log_line("%s: error %lu", url, GetLastError()); answer_close(answer); return GET_LOST; }
  if (!request_shared(request)) { WinHttpCloseHandle(request); answer_close(answer); return GET_CANCELLED; }
  answer->request = request;
  WinHttpSetTimeouts(request, waits->resolve, waits->connect, waits->send, waits->receive);
  if (from > 0) {
    swprintf_s(range, COUNT(range), L"Range: bytes=%llu-", (unsigned long long)from);
    WinHttpAddRequestHeaders(request, range, (DWORD)-1, WINHTTP_ADDREQ_FLAG_ADD);
  }
  GetResult result = GET_LOST;
  int proxy_answers = 0;
  for (int sends = 0; sends < MOST_SENDS; sends++) {
    DWORD size = sizeof answer->status;
    if (!WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
        !WinHttpReceiveResponse(request, NULL)) {
      DWORD error = GetLastError();
      if (error == ERROR_WINHTTP_RESEND_REQUEST) continue;
      if (!g_progress.cancelled) log_line("%s: error %lu", url, error);
      break;
    }
    if (!WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX,
                             &answer->status, &size, WINHTTP_NO_HEADER_INDEX)) break;
    // A redirect may lead through the proxy again, which then asks again.
    if (answer->status == HTTP_STATUS_PROXY_AUTH_REQ && proxy_answers++ < MOST_PROXY_ANSWERS && answer_proxy(request)) continue;
    if (answer->status == 200 || answer->status == 206) return GET_ENDED;
    log_line("%s: answered %lu", url, answer->status);
    result = GET_REFUSED;
    break;
  }
  answer_close(answer);
  return g_progress.cancelled ? GET_CANCELLED : result;
}

// What has arrived, at once. WinHttpReadData alone waits until the buffer is full, for hours if the source trickles.
static BOOL read_some(HINTERNET request, uint8_t *out, size_t capacity, DWORD *got) {
  DWORD ready = 0;
  *got = 0;
  if (!WinHttpQueryDataAvailable(request, &ready)) return FALSE;
  if (ready == 0) return TRUE;
  return WinHttpReadData(request, out, ready < capacity ? ready : (DWORD)capacity, got);
}

GetResult http_get_small(const char *url, BOOL briefly, uint8_t *out, size_t capacity, size_t *length) {
  Answer answer;
  ULONGLONG started = GetTickCount64();
  *length = 0;
  GetResult result = ask(url, 0, briefly ? &BRIEF : &FOR_LIST, &answer);
  if (result != GET_ENDED) return result;
  for (;;) {
    DWORD got;
    if (*length == capacity) { log_line("%s: the answer is too long", url); result = GET_REFUSED; break; }
    if (!read_some(answer.request, out + *length, capacity - *length, &got)) {
      if (!g_progress.cancelled) log_line("%s: broke off, error %lu", url, GetLastError());
      result = GET_LOST;
      break;
    }
    if (got == 0) break;
    *length += got;
    if (GetTickCount64() - started > LIST_MS) { log_line("%s: too slow", url); result = GET_SLOW; break; }
  }
  answer_close(&answer);
  return g_progress.cancelled ? GET_CANCELLED : result;
}

static BOOL header(HINTERNET request, DWORD which, wchar_t *out, DWORD chars) {
  DWORD size = chars * sizeof *out;
  return WinHttpQueryHeaders(request, which, WINHTTP_HEADER_NAME_BY_INDEX, out, &size, WINHTTP_NO_HEADER_INDEX);
}

// Whether the answer can be the file from `at` on, or the whole of it, in which case `*begin` is 0.
static BOOL answer_fits(const Answer *answer, uint64_t at, uint64_t size, uint64_t *begin) {
  wchar_t text[128];
  unsigned long long start, total;
  if (answer->status == 206) {
    if (!header(answer->request, WINHTTP_QUERY_CONTENT_RANGE, text, COUNT(text))) return FALSE;
    int found = swscanf_s(text, L"bytes %llu-%*llu/%llu", &start, &total);
    *begin = at;
    return found >= 1 && start == at && (found < 2 || total == size);
  }
  if (header(answer->request, WINHTTP_QUERY_CONTENT_LENGTH, text, COUNT(text)) && _wcstoui64(text, NULL, 10) != size) return FALSE;
  *begin = 0;
  return TRUE;
}

// The first bytes of an answer that starts the file over. A page that stands in for the package often says no length, and is told
// by not being a program, before it costs anything already downloaded.
static GetResult read_head(HINTERNET request, uint8_t *out, size_t capacity, DWORD *got) {
  *got = 0;
  while (*got < 2) {
    DWORD more;
    if (!read_some(request, out + *got, capacity - *got, &more)) return GET_LOST;
    if (more == 0) return GET_REFUSED;
    *got += more;
  }
  return out[0] == 'M' && out[1] == 'Z' ? GET_ENDED : GET_REFUSED;
}

// Adds to `file` from `*at` on, so that a download that broke off goes on where it stopped, at this source or the next. A source that
// is slow over `slow_after_ms` is left; 0 never leaves it.
GetResult http_get_into(const char *url, HANDLE file, uint64_t *at, uint64_t size, DWORD slow_after_ms) {
  static uint8_t buffer[CHUNK];
  Answer answer;
  LARGE_INTEGER place;
  uint64_t begin;
  DWORD got = 0;
  GetResult result = ask(url, *at, &FOR_PACKAGE, &answer);
  if (result != GET_ENDED) return result;
  if (!answer_fits(&answer, *at, size, &begin)) result = GET_REFUSED;
  else if (begin == 0) result = read_head(answer.request, buffer, sizeof buffer, &got);
  if (result != GET_ENDED) {
    if (!g_progress.cancelled) log_line("%s: %s", url, result == GET_LOST ? "broke off at once" : "answers with something else than the package");
    answer_close(&answer);
    return g_progress.cancelled ? GET_CANCELLED : result;
  }
  *at = begin;
  place.QuadPart = (LONGLONG)*at;
  if (!SetFilePointerEx(file, place, NULL, FILE_BEGIN) || !SetEndOfFile(file)) { answer_close(&answer); return GET_REFUSED; }

  ULONGLONG window = GetTickCount64();
  uint64_t window_at = *at;
  for (;;) {
    DWORD written = 0;
    if (got == 0 && !read_some(answer.request, buffer, sizeof buffer, &got)) {
      if (!g_progress.cancelled) log_line("%s: broke off at %llu of %llu, error %lu", url, (unsigned long long)*at, (unsigned long long)size, GetLastError());
      result = GET_LOST;
      break;
    }
    if (got == 0) {
      log_line("%s: ended at %llu of %llu", url, (unsigned long long)*at, (unsigned long long)size);
      result = GET_LOST;
      break;
    }
    if (*at + got > size) { log_line("%s: sends more than %llu bytes", url, (unsigned long long)size); *at = 0; result = GET_REFUSED; break; }
    if (!WriteFile(file, buffer, got, &written, NULL) || written != got) {
      DWORD error = GetLastError();
      log_line("the download cannot be written: error %lu", error);
      result = error == ERROR_DISK_FULL || error == ERROR_HANDLE_DISK_FULL || error == ERROR_DISK_QUOTA_EXCEEDED ? GET_NO_SPACE : GET_REFUSED;
      break;
    }
    *at += got;
    got = 0;
    InterlockedExchange64(&g_progress.done, (LONG64)*at);
    if (*at == size || g_progress.cancelled) break;
    ULONGLONG now = GetTickCount64();
    if (slow_after_ms > 0 && now - window >= slow_after_ms) {
      if (*at - window_at < (uint64_t)slow_after_ms * SLOW_BYTES_PER_MS) {
        log_line("%s: slow, %llu bytes in %llu s; trying the next source", url, (unsigned long long)(*at - window_at), (now - window) / 1000);
        result = GET_SLOW;
        break;
      }
      window = now;
      window_at = *at;
    }
  }
  answer_close(&answer);
  return g_progress.cancelled ? GET_CANCELLED : result;
}
