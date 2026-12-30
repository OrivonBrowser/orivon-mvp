// Reads the signed list, orivon-setup.txt. Nothing in it is looked at before its signature holds.
//
//   orivon-setup/1 <Ed25519 signature, 128 hex digits>
//   version 0.3.0
//   package Orivon-Setup-0.3.0-x64.exe 163689956 <SHA-256>
//   for x64 17763
//   from https://latest.orivon.eth.limo/Orivon-Setup-0.3.0-x64.exe
//
// The signature covers "orivon-setup/1", a line feed and every byte after the first line. ../README.md lists the words;
// those that belong to no package may stand anywhere.
#include "setup.h"
#include <string.h>
#include "keys.h"
#include "monocypher-ed25519.h"

#define FORMAT "orivon-setup/1"

static int hex_digit(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

static BOOL hex_bytes(const char *text, size_t length, uint8_t *out, size_t count) {
  if (length != count * 2) return FALSE;
  for (size_t i = 0; i < count; i++) {
    int high = hex_digit(text[i * 2]), low = hex_digit(text[i * 2 + 1]);
    if (high < 0 || low < 0) return FALSE;
    out[i] = (uint8_t)(high * 16 + low);
  }
  return TRUE;
}

static BOOL number(const char *text, size_t length, uint64_t *out) {
  uint64_t value = 0;
  if (length == 0 || length > 15) return FALSE;
  for (size_t i = 0; i < length; i++) {
    if (text[i] < '0' || text[i] > '9') return FALSE;
    value = value * 10 + (uint64_t)(text[i] - '0');
  }
  *out = value;
  return TRUE;
}

static BOOL copy(const char *text, size_t length, char *out, size_t capacity) {
  if (length >= capacity) return FALSE;
  memcpy(out, text, length);
  out[length] = 0;
  return TRUE;
}

// A plain .exe name: it becomes a file in our own folder.
static BOOL copy_name(const char *text, size_t length, char *out) {
  if (length < 5 || length > MAX_NAME_CHARS || memcmp(text + length - 4, ".exe", 4) != 0) return FALSE;
  for (size_t i = 0; i < length; i++) {
    char c = text[i];
    BOOL plain = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
    if (!plain && (i == 0 || (c != '.' && c != '-' && c != '_'))) return FALSE;
  }
  return copy(text, length, out, MAX_NAME_CHARS + 1);
}

static BOOL copy_address(const char *text, size_t length, char *out) {
  if (length <= 8 || memcmp(text, "https://", 8) != 0) return FALSE;
  for (size_t i = 0; i < length; i++) if (text[i] <= ' ' || text[i] > '~') return FALSE;
  return copy(text, length, out, MAX_URL);
}

// The next space-separated word of a line.
static const char *word(const char **at, const char *end, size_t *length) {
  while (*at < end && **at == ' ') (*at)++;
  const char *start = *at;
  while (*at < end && **at != ' ') (*at)++;
  *length = (size_t)(*at - start);
  return start;
}

static BOOL is(const char *text, size_t length, const char *expected) {
  return length == strlen(expected) && memcmp(text, expected, length) == 0;
}

static BOOL signed_by_us(const uint8_t *body, size_t length, const uint8_t signature[64]) {
  size_t head = sizeof FORMAT;                       // the final zero's place holds the line feed
  uint8_t *message = HeapAlloc(GetProcessHeap(), 0, head + length);
  if (!message) return FALSE;
  memcpy(message, FORMAT "\n", head);
  memcpy(message + head, body, length);
  BOOL good = FALSE;
  for (size_t i = 0; i < COUNT(TRUSTED_KEYS) && !good; i++) {
    good = crypto_ed25519_check(signature, TRUSTED_KEYS[i], message, head + length) == 0;
  }
  HeapFree(GetProcessHeap(), 0, message);
  return good;
}

BOOL list_read(const uint8_t *bytes, size_t length, const System *system, Release *out) {
  const char *text = (const char *)bytes, *end = text + length;
  const size_t head = sizeof FORMAT + 128;           // the format, a space and the signature
  uint8_t signature[64];
  memset(out, 0, sizeof *out);
  if (length <= head || memcmp(text, FORMAT " ", sizeof FORMAT) != 0 || text[head] != '\n') return FALSE;
  if (!hex_bytes(text + sizeof FORMAT, 128, signature, 64)) return FALSE;
  const char *line = text + head + 1;
  if (!signed_by_us((const uint8_t *)line, (size_t)(end - line), signature)) return FALSE;

  Release here;                                      // the package being read, kept once a `for` line names this system
  BOOL chosen = FALSE, reading = FALSE, sound = FALSE;
  memset(&here, 0, sizeof here);
  while (line < end) {
    const char *stop = memchr(line, '\n', (size_t)(end - line));
    if (!stop) stop = end;
    const char *at = line, *rest;
    size_t key_length, a_length, b_length, c_length;
    const char *key = word(&at, stop, &key_length);
    rest = at < stop ? at + 1 : at;
    size_t rest_length = (size_t)(stop - rest);
    line = stop < end ? stop + 1 : end;

    // A word this program does not know is skipped: a later list may say more to other readers.
    if (is(key, key_length, "version")) {
      if (!copy(rest, rest_length, out->version, sizeof out->version)) return FALSE;
    } else if (is(key, key_length, "serial")) {
      if (!number(rest, rest_length, &out->serial)) return FALSE;
    } else if (is(key, key_length, "title")) {
      if (!copy(rest, rest_length, out->title, sizeof out->title)) return FALSE;
    } else if (is(key, key_length, "page")) {
      if (!copy_address(rest, rest_length, out->page)) return FALSE;
    } else if (is(key, key_length, "otherwise")) {
      if (!copy(rest, rest_length, out->otherwise, sizeof out->otherwise)) return FALSE;
    } else if (is(key, key_length, "smart-app-control")) {
      if (!copy_address(rest, rest_length, out->store)) return FALSE;
    } else if (is(key, key_length, "package")) {
      reading = !chosen;
      if (chosen) continue;
      memset(&here, 0, sizeof here);
      const char *a = word(&at, stop, &a_length), *b = word(&at, stop, &b_length), *c = word(&at, stop, &c_length);
      sound = copy_name(a, a_length, here.name) && number(b, b_length, &here.size) && here.size > 0 &&
              hex_bytes(c, c_length, here.sha256, 32);
    } else if (reading && is(key, key_length, "for")) {
      uint64_t build;
      const char *a = word(&at, stop, &a_length), *b = word(&at, stop, &b_length);
      if (sound && is(a, a_length, system->machine) && number(b, b_length, &build) && system->build >= build) chosen = TRUE;
    } else if (reading && is(key, key_length, "from")) {
      if (here.sources < MAX_SOURCES && copy_address(rest, rest_length, here.source[here.sources])) here.sources++;
    } else if (reading && is(key, key_length, "arguments")) {
      if (!copy(rest, rest_length, here.arguments, sizeof here.arguments)) sound = FALSE;
    }
  }
  if (out->version[0] == 0) return FALSE;
  if (chosen && sound && here.sources > 0) {
    out->has_package = TRUE;
    memcpy(out->name, here.name, sizeof here.name);
    memcpy(out->sha256, here.sha256, sizeof here.sha256);
    memcpy(out->source, here.source, sizeof here.source);
    memcpy(out->arguments, here.arguments, sizeof here.arguments);
    out->size = here.size;
    out->sources = here.sources;
  }
  return TRUE;
}
