// What stands in for Java in e2e-jvm-jar.test.ts where no Java was built: a program that is started as Java is, with its options,
// `-jar <file>` and the arguments, and does what the program in that jar does with the same calls and the same lines printed.
// It is checked in as deflated base64 in stand-in.generated.json, which build.mjs beside it writes.

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <poll.h>
#include <pthread.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;
static const char *jar;

static struct sockaddr_in here(int port) {
  struct sockaddr_in address = { .sin_family = AF_INET, .sin_port = htons((unsigned short)port) };
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  return address;
}

static int write_file(const char *file, const char *text) {
  int fd = open(file, O_WRONLY | O_CREAT | O_TRUNC, 0644);
  size_t length = strlen(text);
  if (fd < 0 || write(fd, text, length) != (ssize_t)length || close(fd)) { printf("write refused: %s\n", strerror(errno)); return 1; }
  printf("wrote %zu bytes\n", length);
  return 0;
}

static int read_file(const char *file) {
  char text[4096];
  int fd = open(file, O_RDONLY);
  ssize_t got = fd < 0 ? -1 : read(fd, text, sizeof text - 1);
  if (got < 0) { printf("read refused: %s\n", strerror(errno)); return 1; }
  close(fd);
  text[got] = 0;
  printf("read %s\n", text);
  return 0;
}

// One request to a connection, as the pages of a small server need. A body comes with its length.
static int answer(int connection) {
  char in[8192], out[1024];
  size_t used = 0, wanted = 0;
  char *body = NULL;
  while (used < sizeof in - 1) {
    ssize_t got = read(connection, in + used, sizeof in - 1 - used);
    if (got <= 0) break;
    used += (size_t)got;
    in[used] = 0;
    if (!body && (body = strstr(in, "\r\n\r\n"))) {
      const char *length = strcasestr(in, "content-length:");
      body += 4;
      wanted = length && length < body ? strtoul(length + 15, NULL, 10) : 0;
    }
    if (body && used - (size_t)(body - in) >= wanted) break;
  }
  if (!body) return 0;
  char method[16] = "", path[1024] = "";
  sscanf(in, "%15s %1023s", method, path);
  const char *type = "text/plain; charset=utf-8";
  int stop = !strncmp(path, "/stop", 5);
  if (stop) strcpy(out, "stopping");
  else if (!strncmp(path, "/echo", 5)) snprintf(out, sizeof out, "%s %s %s", method, path, body);
  else {
    type = "text/html; charset=utf-8";
    strcpy(out, "<!doctype html><html><head><title>page of the program</title></head><body><h1>served by the program</h1></body></html>");
  }
  dprintf(connection, "HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %zu\r\nConnection: close\r\n\r\n%s", type, strlen(out), out);
  return stop;
}

// Java's server accepts on a thread of its own while main waits.
static void *accept_all(void *server) {
  for (int stopped = 0; !stopped;) {
    int connection = accept(*(int *)server, NULL, NULL);
    if (connection < 0) return NULL;
    stopped = answer(connection);
    close(connection);
  }
  return NULL;
}

static int serve(int port) {
  struct sockaddr_in address = here(port);
  int server = socket(AF_INET, SOCK_STREAM, 0), on = 1;
  pthread_t accepts;
  setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
  if (server < 0 || bind(server, (struct sockaddr *)&address, sizeof address) || listen(server, 50)) {
    printf("serve refused: %s\n", strerror(errno));
    return 1;
  }
  if (pthread_create(&accepts, NULL, accept_all, &server)) { printf("no thread\n"); return 1; }
  printf("listening on %d\n", port);
  pthread_join(accepts, NULL);
  close(server);
  printf("stopped\n");
  return 0;
}

static int dial_tcp(int port) {
  struct sockaddr_in to = here(port);
  char text[256];
  size_t used = 0;
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0 || connect(fd, (struct sockaddr *)&to, sizeof to)) { printf("TCP refused: %s\n", strerror(errno)); return 1; }
  if (write(fd, "ping by TCP\n", 12) != 12) { printf("TCP refused: %s\n", strerror(errno)); return 1; }
  for (ssize_t got; used < sizeof text - 1 && !memchr(text, '\n', used) && (got = read(fd, text + used, sizeof text - 1 - used)) > 0;) used += (size_t)got;
  close(fd);
  text[used] = 0;
  text[strcspn(text, "\n")] = 0;
  printf("TCP answered: %s\n", text);
  return 0;
}

// Java binds its datagram socket to a free port of every address before it sends.
static int dial_udp(int port) {
  struct sockaddr_in to = here(port), any = { .sin_family = AF_INET };
  char text[1500];
  int fd = socket(AF_INET, SOCK_DGRAM, 0);
  if (fd < 0 || bind(fd, (struct sockaddr *)&any, sizeof any) || sendto(fd, "ping by UDP", 11, 0, (struct sockaddr *)&to, sizeof to) != 11) {
    printf("UDP refused: %s\n", strerror(errno));
    return 1;
  }
  struct pollfd ready = { .fd = fd, .events = POLLIN };
  if (poll(&ready, 1, 5000) == 0) { printf("UDP silent\n"); close(fd); return 1; }
  ssize_t got = recv(fd, text, sizeof text - 1, 0);
  if (got < 0) { printf("UDP refused: %s\n", strerror(errno)); close(fd); return 1; }
  close(fd);
  text[got] = 0;
  printf("UDP answered: %s\n", text);
  return 0;
}

// The second program is this one again, by the path Java finds itself at.
static int child(void) {
  char program[1024], text[1024];
  int out[2], status = 0;
  size_t used = 0;
  pid_t pid;
  posix_spawn_file_actions_t actions;
  snprintf(program, sizeof program, "%s/bin/java", getenv("JAVA_HOME") ? getenv("JAVA_HOME") : "");
  if (pipe(out)) { printf("pipe: %s\n", strerror(errno)); return 1; }
  posix_spawn_file_actions_init(&actions);
  posix_spawn_file_actions_adddup2(&actions, out[1], 1);
  posix_spawn_file_actions_adddup2(&actions, out[1], 2);
  posix_spawn_file_actions_addclose(&actions, out[0]);
  posix_spawn_file_actions_addclose(&actions, out[1]);
  char *argv[] = { program, "-cp", (char *)jar, "Main", "say", "hello", NULL };
  int failed = posix_spawn(&pid, program, &actions, NULL, argv, environ);
  close(out[1]);
  if (failed) { printf("start %s: %s\n", program, strerror(failed)); return 1; }
  for (ssize_t got; used < sizeof text - 1 && (got = read(out[0], text + used, sizeof text - 1 - used)) > 0;) used += (size_t)got;
  text[used] = 0;
  printf("%s", text);
  waitpid(pid, &status, 0);
  printf("the second program ended with %d\n", WIFEXITED(status) ? WEXITSTATUS(status) : -1);
  return 0;
}

int main(int argc, char **argv) {
  int at = 1;
  setvbuf(stdout, NULL, _IOLBF, 0);
  // Java's own options, then `-jar <file>` or `-cp <file> Main`.
  for (; at < argc && argv[at][0] == '-'; at++) {
    if (!strcmp(argv[at], "-jar") && at + 1 < argc) { jar = argv[++at]; at++; break; }
    if (!strcmp(argv[at], "-cp") && at + 2 < argc) { jar = argv[at + 1]; at += 3; break; }
  }
  if (!jar || access(jar, R_OK)) { printf("Error: Unable to access jarfile %s\n", jar ? jar : "(none)"); return 1; }
  argc -= at;
  argv += at;
  const char *what = argc > 0 ? argv[0] : "";
  if (!strcmp(what, "serve") && argc > 1) return serve(atoi(argv[1]));
  if (!strcmp(what, "dial") && argc > 2) { int tcp = dial_tcp(atoi(argv[1])), udp = dial_udp(atoi(argv[2])); return tcp || udp; }
  if (!strcmp(what, "child")) return child();
  if (!strcmp(what, "say") && argc > 1) { printf("said by the second program: %s\n", argv[1]); return 5; }
  if (!strcmp(what, "write") && argc > 2) return write_file(argv[1], argv[2]);
  if (!strcmp(what, "read") && argc > 1) return read_file(argv[1]);
  if (!strcmp(what, "all") && argc > 4) {
    write_file(argv[4], "written beside a server");
    dial_tcp(atoi(argv[2]));
    dial_udp(atoi(argv[3]));
    child();
    return serve(atoi(argv[1]));
  }
  printf("usage: serve | dial | child | say | write | read | all\n");
  return 64;
}
