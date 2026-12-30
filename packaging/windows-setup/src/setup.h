// Shared by the parts of the Windows setup program. ../README.md says what each file does and why none of it may change.
#ifndef ORIVON_SETUP_H
#define ORIVON_SETUP_H

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <stdint.h>

#define COUNT(a) (sizeof(a) / sizeof((a)[0]))

enum { MAX_LIST_BYTES = 64 * 1024, MAX_SOURCES = 8, MAX_URL = 1024, MAX_NAME_CHARS = 100, MAX_TITLE = 128, MAX_TEXT = 512 };

// What the signed list says to this computer.
typedef struct {
  char version[32];
  uint64_t serial;                       // of two lists, the one with the higher number is the newer
  BOOL has_package;                      // FALSE: no package is for this system, and `otherwise` says why
  char name[MAX_NAME_CHARS + 1];
  uint64_t size;
  uint8_t sha256[32];
  int sources;
  char source[MAX_SOURCES][MAX_URL];     // https addresses, in the order to try them
  char arguments[MAX_TEXT];              // put before the person's own arguments
  char title[MAX_TITLE], otherwise[MAX_TEXT];   // UTF-8, shown when no package is for this system
  char page[MAX_URL];                    // https page behind the button for more help; empty: the one built in
  char store[MAX_URL];                   // https page to offer when Smart App Control is on; empty: never offer it
} Release;

// The system the list is read for. `machine` is "x64", "arm64" or "x86".
typedef struct { const char *machine; DWORD build; } System;

typedef enum { STAGE_LOOKING, STAGE_DOWNLOADING, STAGE_WAITING, STAGE_CHECKING, STAGE_STARTING } Stage;

// Written by the worker thread and read by the window; `lock` guards `version`, `request` and the log.
typedef struct {
  CRITICAL_SECTION lock;
  volatile LONG cancelled;
  volatile LONG stage;
  volatile LONG64 done, total;
  char version[32];
  void *request;                         // the open WinHTTP request, so that a cancel can end a blocked read
  HWND volatile window;                  // for a question Windows puts in our name
} Progress;
extern Progress g_progress;

typedef enum {
  OUTCOME_NOT_STARTED,
  OUTCOME_STARTED,
  OUTCOME_CANCELLED,
  OUTCOME_NO_LIST,                       // no source gave a list signed by one of our keys
  OUTCOME_NOT_FOR_THIS_SYSTEM,
  OUTCOME_SMART_APP_CONTROL,
  OUTCOME_NO_DOWNLOAD,                   // no source gave the package the list names
  OUTCOME_NO_SPACE,
  OUTCOME_NO_FOLDER,
  OUTCOME_BLOCKED                        // Windows or an antivirus took it away or refused to start it
} Outcome;

// log.c
void log_open(void);
void log_line(const char *format, ...);
void log_tail(wchar_t *out, size_t chars);

// list.c: no Windows call but memory, so that a test can hand it any bytes.
BOOL list_read(const uint8_t *bytes, size_t length, const System *system, Release *out);

// http.c
BOOL http_open(DWORD windows_build);
void http_newer(void);
void http_close(void);
void http_cancel(void);
typedef enum {
  GET_ENDED,
  GET_LOST,                              // no connection, or one that broke off
  GET_REFUSED,                           // the source answered, with something else than was asked
  GET_SLOW,
  GET_NO_SPACE,
  GET_CANCELLED
} GetResult;
GetResult http_get_small(const char *url, BOOL briefly, uint8_t *out, size_t capacity, size_t *length);
GetResult http_get_into(const char *url, HANDLE file, uint64_t *at, uint64_t size, BOOL may_leave_when_slow);

// package.c
Outcome package_download(const Release *release, uint64_t *needed);
Outcome package_start(const Release *release, const wchar_t *own_arguments, HANDLE *process);
void package_clean(void);

#endif
