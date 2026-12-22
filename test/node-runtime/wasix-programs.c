// The programs of e2e-wasix-programs.test.ts, one command for each case. They are checked in as deflated base64 in
// wasix-programs.generated.json: `main` built with `wasixcc -Oz wasix-programs.c -o main.wasm`, and `fork`, the same
// source built with `WASIXCC_WASM_EXCEPTIONS=no` (asyncify, which `fork` needs).

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

static const char *outcome(int failed) { return failed ? strerror(errno) : "ok"; }

static int print_case(int argc, char **argv) {
  char line[256];
  printf("args");
  for (int i = 2; i < argc; i++) printf(" [%s]", argv[i]);
  printf("\n");
  while (fgets(line, sizeof line, stdin)) printf("in %s", line);
  fprintf(stderr, "to stderr\n");
  return 3;
}

static int files_case(void) {
  char text[128] = {0};
  FILE *in = fopen("/from-page.txt", "r");
  if (!in || !fgets(text, sizeof text, in)) { printf("read %s\n", strerror(errno)); return 1; }
  fclose(in);
  printf("read %s\n", text);
  FILE *out = fopen("/from-program.txt", "w");
  if (!out) { printf("write %s\n", strerror(errno)); return 1; }
  fputs("written by a program", out);
  fclose(out);
  printf("write ok\n");
  return 0;
}

static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static long total;

static void *count(void *arg) {
  for (int i = 0; i < 1000; i++) {
    pthread_mutex_lock(&lock);
    total++;
    pthread_mutex_unlock(&lock);
  }
  return arg;
}

static int threads_case(int n) {
  pthread_t threads[256];
  int started = 0;
  while (started < n && started < 256 && pthread_create(&threads[started], NULL, count, NULL) == 0) started++;
  for (int i = 0; i < started; i++) pthread_join(threads[i], NULL);
  printf("threads %d total %ld\n", started, total);
  return 0;
}

// The exceptions build has no `fork`: the cases that need it are the asyncify build's.
#ifndef __wasm_exception_handling__

// fork, a pipe, exec of another program the site serves, and waitpid.
static int fork_case(void) {
  int fds[2], status = 0;
  char text[512] = {0};
  size_t used = 0;
  ssize_t got;
  if (pipe(fds)) { printf("pipe %s\n", strerror(errno)); return 1; }
  pid_t child = fork();
  if (child < 0) { printf("fork %s\n", strerror(errno)); return 1; }
  if (child == 0) {
    dup2(fds[1], 1);
    close(fds[0]);
    close(fds[1]);
    execl("/bin/main.wasm", "main", "say", "from exec", (char *)0);
    printf("exec %s\n", strerror(errno));
    _exit(9);
  }
  close(fds[1]);
  while (used < sizeof text - 1 && (got = read(fds[0], text + used, sizeof text - 1 - used)) > 0) used += (size_t)got;
  pid_t ended = waitpid(child, &status, 0);
  printf("child said %s", text);
  printf("waited %d exit %d\n", ended == child, WIFEXITED(status) ? WEXITSTATUS(status) : -1);
  return 0;
}

static int forks_case(int n) {
  int ok = 0;
  for (int i = 0; i < n; i++) {
    int status;
    pid_t child = fork();
    if (child < 0) { printf("fork %d %s\n", i, strerror(errno)); break; }
    if (child == 0) _exit(0);
    if (waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status) == 0) ok++;
  }
  printf("forked %d\n", ok);
  return ok == n ? 0 : 1;
}

// Processes held alive at once, to the family's limit: each child waits for the pipe to close, and the pipe for a line
// of the input or its end.
static int hold_case(int n) {
  int fds[2], started = 0;
  pid_t children[256];
  char byte;
  if (pipe(fds)) return 1;
  for (; started < n && started < 256; started++) {
    pid_t child = fork();
    if (child < 0) { printf("refused after %d: %s\n", started, strerror(errno)); break; }
    if (child == 0) { close(fds[1]); if (read(fds[0], &byte, 1)) {} _exit(0); }
    children[started] = child;
  }
  printf("held %d\n", started);
  fflush(stdout);
  if (getchar()) {}
  close(fds[0]);
  close(fds[1]);
  int ended = 0;
  for (int i = 0; i < started; i++) if (waitpid(children[i], NULL, 0) == children[i]) ended++;
  printf("ended %d\n", ended);
  return 0;
}

#endif

static struct sockaddr_in endpoint(const char *host, const char *port) {
  struct sockaddr_in address = {0};
  address.sin_family = AF_INET;
  address.sin_port = htons((unsigned short)atoi(port));
  inet_pton(AF_INET, host, &address.sin_addr);
  return address;
}

static int serve_case(const char *port, const char *host) {
  struct sockaddr_in address = endpoint(host, port);
  char text[128] = {0};
  int server = socket(AF_INET, SOCK_STREAM, 0);
  if (server < 0 || bind(server, (struct sockaddr *)&address, sizeof address) || listen(server, 4)) {
    printf("listen %s\n", strerror(errno));
    return 1;
  }
  printf("listening\n");
  fflush(stdout);
  int peer = accept(server, NULL, NULL);
  if (peer < 0) { printf("accept %s\n", strerror(errno)); return 1; }
  ssize_t got = read(peer, text, sizeof text - 1);
  if (got > 0 && write(peer, text, (size_t)got) != got) return 1;
  close(peer);
  printf("served %s", text);
  return 0;
}

static int dial_case(const char *port) {
  struct sockaddr_in address = endpoint("127.0.0.1", port);
  char text[128] = {0};
  int client = socket(AF_INET, SOCK_STREAM, 0);
  if (client < 0 || connect(client, (struct sockaddr *)&address, sizeof address)) {
    printf("connect %s\n", strerror(errno));
    return 1;
  }
  if (write(client, "ping\n", 5) != 5) { printf("send %s\n", strerror(errno)); return 1; }
  ssize_t got = read(client, text, sizeof text - 1);
  printf("got %s", got > 0 ? text : "nothing\n");
  return 0;
}

#ifndef __wasm_exception_handling__

// A listener on the loopback address that a forked child reaches, held open after it for a line of the input or its end.
static int family_case(const char *port) {
  struct sockaddr_in address = endpoint("127.0.0.1", port);
  char text[16] = {0};
  int status = 0, server = socket(AF_INET, SOCK_STREAM, 0);
  if (server < 0 || bind(server, (struct sockaddr *)&address, sizeof address) || listen(server, 4)) {
    printf("listen %s\n", strerror(errno));
    return 1;
  }
  pid_t child = fork();
  if (child < 0) { printf("fork %s\n", strerror(errno)); return 1; }
  if (child == 0) {
    int failed = dial_case(port);
    fflush(stdout);
    _exit(failed);
  }
  int peer = accept(server, NULL, NULL);
  ssize_t got = peer < 0 ? -1 : read(peer, text, sizeof text - 1);
  if (got > 0 && write(peer, text, (size_t)got) != got) return 1;
  if (peer >= 0) close(peer);
  waitpid(child, &status, 0);
  printf("child ended %d\n", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
  fflush(stdout);
  if (getchar()) {}
  return 0;
}

#endif

static volatile sig_atomic_t terminated;
static void on_term(int number) { terminated = number; }

static int wait_case(void) {
  signal(SIGTERM, on_term);
  printf("ready %d\n", (int)getpid());
  fflush(stdout);
  while (!terminated) sleep(1);
  printf("caught %s\n", terminated == SIGTERM ? "SIGTERM" : "another signal");
  return 7;
}

static int terminal_case(void) {
  struct winsize size = {0};
  char line[128];
  ioctl(0, TIOCGWINSZ, &size);
  printf("tty %d%d%d %dx%d\n", isatty(0), isatty(1), isatty(2), size.ws_col, size.ws_row);
  fflush(stdout);
  if (fgets(line, sizeof line, stdin)) printf("line %s", line);
  return 0;
}

// What this program can see of a process that is not one of its own: the one named, and every number to 4096.
static int probe_case(int pid) {
  int seen = 0;
  // The C library answers `kill` with the error number itself.
  printf("exists %d\n", kill(pid, 0));
  printf("kill %d\n", kill(pid, SIGKILL));
  for (int other = 1; other <= 4096; other++) if (other != getpid() && kill(other, 0) == 0) seen++;
  printf("others %d\n", seen);
  return 0;
}

static int touch_case(void) {
  int fd = open("/kept.txt", O_RDONLY);
  printf("read %s\n", outcome(fd < 0));
  fd = open("/made.txt", O_WRONLY | O_CREAT, 0600);
  printf("create %s\n", outcome(fd < 0 || write(fd, "x", 1) != 1));
  return 0;
}

int main(int argc, char **argv) {
  const char *name = argc > 1 ? argv[1] : "";
  const char *value = argc > 2 ? argv[2] : "";
  if (!strcmp(name, "say")) { printf("%s\n", value); return 0; }
  if (!strcmp(name, "print")) return print_case(argc, argv);
  if (!strcmp(name, "files")) return files_case();
  if (!strcmp(name, "threads")) return threads_case(atoi(value));
#ifndef __wasm_exception_handling__
  if (!strcmp(name, "fork")) return fork_case();
  if (!strcmp(name, "forks")) return forks_case(atoi(value));
  if (!strcmp(name, "hold")) return hold_case(atoi(value));
  if (!strcmp(name, "family")) return family_case(value);
#endif
  if (!strcmp(name, "serve")) return serve_case(value, argc > 3 ? argv[3] : "127.0.0.1");
  if (!strcmp(name, "dial")) return dial_case(value);
  if (!strcmp(name, "wait")) return wait_case();
  if (!strcmp(name, "terminal")) return terminal_case();
  if (!strcmp(name, "probe")) return probe_case(atoi(value));
  if (!strcmp(name, "touch")) return touch_case();
  return 64;
}
