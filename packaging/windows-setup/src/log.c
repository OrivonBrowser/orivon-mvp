// The log of the last run, %TEMP%\Orivon-Setup.log, and its last lines for the window that says what went wrong.
#include "setup.h"
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

static HANDLE file = INVALID_HANDLE_VALUE;
static char tail[4096];

void log_open(void) {
  wchar_t path[MAX_PATH + 32];
  DWORD n = GetTempPathW(MAX_PATH + 1, path);
  tail[0] = 0;
  if (file != INVALID_HANDLE_VALUE || n == 0 || n > MAX_PATH) return;
  CreateDirectoryW(path, NULL);
  wcscat_s(path, COUNT(path), L"Orivon-Setup.log");
  // Never through a link another program may have left there.
  file = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ, NULL, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
  BY_HANDLE_FILE_INFORMATION info;
  if (file == INVALID_HANDLE_VALUE) return;
  if (!GetFileInformationByHandle(file, &info) || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) || info.nNumberOfLinks != 1) {
    CloseHandle(file);
    file = INVALID_HANDLE_VALUE;
    return;
  }
  SetEndOfFile(file);
}

void log_line(const char *format, ...) {
  char text[1400], line[1500];
  SYSTEMTIME now;
  va_list args;
  va_start(args, format);
  _vsnprintf_s(text, sizeof text, _TRUNCATE, format, args);
  va_end(args);
  GetSystemTime(&now);
  _snprintf_s(line, sizeof line, _TRUNCATE, "%02d:%02d:%02d %s\r\n", now.wHour, now.wMinute, now.wSecond, text);
  size_t length = strlen(line);
  EnterCriticalSection(&g_progress.lock);
  if (file != INVALID_HANDLE_VALUE) {
    DWORD written;
    WriteFile(file, line, (DWORD)length, &written, NULL);
  }
  while (strlen(tail) + length + 1 > sizeof tail) {
    char *next = strchr(tail, '\n');
    if (!next) { tail[0] = 0; break; }
    memmove(tail, next + 1, strlen(next + 1) + 1);
  }
  strcat_s(tail, sizeof tail, line);
  LeaveCriticalSection(&g_progress.lock);
}

void log_tail(wchar_t *out, size_t chars) {
  EnterCriticalSection(&g_progress.lock);
  const char *from = tail + strlen(tail);
  for (int lines = 0; from > tail; from--) if (from[-1] == '\n' && ++lines > 12) break;
  if (!MultiByteToWideChar(CP_UTF8, 0, from, -1, out, (int)chars)) out[0] = 0;
  LeaveCriticalSection(&g_progress.lock);
}
