// Commands read from stdin, one a line, each answered with one line: what a program sees of the network and of files. The spec
// changes the site's grants between lines. Built with `wasixcc -Oz wasix-grants.c -o main.wasm` and, for fork, with
// `WASIXCC_WASM_EXCEPTIONS=no` and `-DFORKING`.

#include <arpa/inet.h>
#include <arpa/nameser.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <pthread.h>
#include <resolv.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/time.h>
#include <sys/un.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

extern char **environ;

static const char *err(int e) {
  switch (e) {
    case 0: return "ok";
    case EACCES: return "EACCES";
    case EPERM: return "EPERM";
    case ENOENT: return "ENOENT";
    case EEXIST: return "EEXIST";
    case EIO: return "EIO";
    case EBADF: return "EBADF";
    case ENOSPC: return "ENOSPC";
    case EDQUOT: return "EDQUOT";
    case EFBIG: return "EFBIG";
    case EPIPE: return "EPIPE";
    case ECONNRESET: return "ECONNRESET";
    case ECONNREFUSED: return "ECONNREFUSED";
    case ECONNABORTED: return "ECONNABORTED";
    case ENOTCONN: return "ENOTCONN";
    case ETIMEDOUT: return "ETIMEDOUT";
    case EHOSTUNREACH: return "EHOSTUNREACH";
    case ENETUNREACH: return "ENETUNREACH";
    case ENETDOWN: return "ENETDOWN";
    case EADDRINUSE: return "EADDRINUSE";
    case EADDRNOTAVAIL: return "EADDRNOTAVAIL";
    case EAGAIN: return "EAGAIN";
    case EINVAL: return "EINVAL";
    case ENOBUFS: return "ENOBUFS";
    case ENODEV: return "ENODEV";
    case ENOTSUP: return "ENOTSUP";
    case ENOSYS: return "ENOSYS";
    case ENOTDIR: return "ENOTDIR";
    case ELOOP: return "ELOOP";
    case EXDEV: return "EXDEV";
    case EROFS: return "EROFS";
    default: { static char other[32]; snprintf(other, sizeof other, "errno %d", e); return other; }
  }
}
#define R(failed) err((failed) ? errno : 0)

static int kept_tcp = -1, kept_udp = -1, kept_listen = -1, kept_file = -1;

static struct sockaddr_in at(const char *host, int port) {
  struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(port)};
  if (inet_pton(AF_INET, host, &a.sin_addr) != 1) {
    struct addrinfo hints = {.ai_family = AF_INET, .ai_socktype = SOCK_STREAM}, *found;
    if (getaddrinfo(host, NULL, &hints, &found) == 0) {
      a.sin_addr = ((struct sockaddr_in *)found->ai_addr)->sin_addr;
      freeaddrinfo(found);
    }
  }
  return a;
}

/* Connects without blocking and answers the errno, or 0; -1 where nothing was told within 8 s. */
static int dial(int fd, const char *host, int port) {
  struct sockaddr_in a = at(host, port);
  fcntl(fd, F_SETFL, O_NONBLOCK);
  if (connect(fd, (void *)&a, sizeof a) == 0) return 0;
  if (errno != EINPROGRESS) return errno;
  struct pollfd p = {.fd = fd, .events = POLLOUT};
  if (poll(&p, 1, 8000) != 1) return -1;
  int e = 0;
  socklen_t n = sizeof e;
  getsockopt(fd, SOL_SOCKET, SO_ERROR, &e, &n);
  return e;
}

static void readable(int fd, int ms) {
  struct pollfd p = {.fd = fd, .events = POLLIN};
  poll(&p, 1, ms);
}

static void say_read(char *out, size_t room, int fd) {
  char data[64];
  readable(fd, 1500);
  ssize_t n = recv(fd, data, sizeof data - 1, MSG_DONTWAIT);
  if (n < 0) snprintf(out, room, "%s", err(errno));
  else { data[n] = 0; snprintf(out, room, "read %zd %s", n, data); }
}

static void command(int argc, char **argv, char *out, size_t room);

struct job { int argc; char **argv; char *out; size_t room; };
static void *in_thread(void *p) { struct job *j = p; command(j->argc, j->argv, j->out, j->room); return NULL; }

static void *in_background(void *p) {
  struct job *j = p;
  command(j->argc, j->argv, j->out, j->room);
  printf("bg: %s\n", j->out);
  return NULL;
}

static void command(int argc, char **argv, char *out, size_t room) {
  const char *c = argv[0], *a = argc > 1 ? argv[1] : "", *b = argc > 2 ? argv[2] : "";
  int n = argc > 2 ? atoi(b) : 0;
  if (!strcmp(c, "tcp")) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    int e = dial(fd, a, n);
    if (e) { snprintf(out, room, "connect %s", e < 0 ? "HUNG" : err(e)); close(fd); return; }
    ssize_t w = send(fd, "hi", 2, MSG_NOSIGNAL);
    char back[64];
    say_read(back, sizeof back, fd);
    snprintf(out, room, "connect ok send %s %s", R(w < 0), back);
    close(fd);
  } else if (!strcmp(c, "tcp6") || !strcmp(c, "udp6")) {
    int stream = c[0] == 't';
    int fd = socket(AF_INET6, stream ? SOCK_STREAM : SOCK_DGRAM, 0);
    if (fd < 0) { snprintf(out, room, "socket %s", err(errno)); return; }
    struct sockaddr_in6 to = {.sin6_family = AF_INET6, .sin6_port = htons(n)};
    inet_pton(AF_INET6, a, &to.sin6_addr);
    int r = connect(fd, (void *)&to, sizeof to);
    if (r) snprintf(out, room, "connect %s", err(errno));
    else {
      ssize_t w = send(fd, "v6", 2, MSG_NOSIGNAL);
      const char *sent = R(w < 0);
      char first[32], back[64];
      snprintf(first, sizeof first, "%s", sent);
      say_read(back, sizeof back, fd);
      snprintf(out, room, "connect ok send %s %s", first, back);
    }
    close(fd);
  } else if (!strcmp(c, "tcpb")) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in to = at(a, n);
    int r = connect(fd, (void *)&to, sizeof to);
    snprintf(out, room, "connect %s", R(r));
    close(fd);
  } else if (!strcmp(c, "keep")) {
    kept_tcp = socket(AF_INET, SOCK_STREAM, 0);
    int e = dial(kept_tcp, a, n);
    fcntl(kept_tcp, F_SETFL, 0);
    snprintf(out, room, "connect %s", e < 0 ? "HUNG" : err(e));
  } else if (!strcmp(c, "kw")) {
    ssize_t w = send(kept_tcp, "more", 4, MSG_NOSIGNAL);
    snprintf(out, room, "send %s", R(w < 0));
  } else if (!strcmp(c, "kr")) {
    say_read(out, room, kept_tcp);
  } else if (!strcmp(c, "udp") || !strcmp(c, "udpc")) {
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in to = at(a, n);
    ssize_t w;
    if (c[3]) {
      int r = connect(fd, (void *)&to, sizeof to);
      w = r ? -1 : send(fd, "dg", 2, 0);
      if (r) { snprintf(out, room, "connect %s", err(errno)); close(fd); return; }
    } else w = sendto(fd, "dg", 2, 0, (void *)&to, sizeof to);
    const char *sent = R(w < 0);
    char first[32];
    snprintf(first, sizeof first, "%s", sent);
    char back[64];
    say_read(back, sizeof back, fd);
    snprintf(out, room, "send %s then %s", first, back);
    close(fd);
  } else if (!strcmp(c, "ubind")) {
    kept_udp = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in me = at(a, n);
    int r = bind(kept_udp, (void *)&me, sizeof me);
    snprintf(out, room, "bind %s", R(r));
  } else if (!strcmp(c, "usend")) {
    struct sockaddr_in to = at(a, n);
    ssize_t w = sendto(kept_udp, "kept", 4, 0, (void *)&to, sizeof to);
    snprintf(out, room, "send %s", R(w < 0));
  } else if (!strcmp(c, "urecv")) {
    say_read(out, room, kept_udp);
  } else if (!strcmp(c, "listen")) {
    kept_listen = socket(AF_INET, SOCK_STREAM, 0);
    struct sockaddr_in me = at(a, n);
    int r = bind(kept_listen, (void *)&me, sizeof me);
    if (r) { snprintf(out, room, "bind %s", err(errno)); return; }
    r = listen(kept_listen, 4);
    if (r) { snprintf(out, room, "listen %s", err(errno)); return; }
    snprintf(out, room, "listen ok");
  } else if (!strcmp(c, "accept")) {
    fcntl(kept_listen, F_SETFL, O_NONBLOCK);
    readable(kept_listen, 1500);
    int fd = accept(kept_listen, NULL, NULL);
    snprintf(out, room, "accept %s", R(fd < 0));
    if (fd >= 0) { send(fd, "welcome", 7, MSG_NOSIGNAL); close(fd); }
  } else if (!strcmp(c, "baccept")) {
    fcntl(kept_listen, F_SETFL, 0);
    int fd = accept(kept_listen, NULL, NULL);
    snprintf(out, room, "accept %s", R(fd < 0));
    if (fd >= 0) close(fd);
  } else if (!strcmp(c, "bread")) {
    char data[64];
    fcntl(kept_tcp, F_SETFL, 0);
    ssize_t r = recv(kept_tcp, data, sizeof data, 0);
    if (r < 0) snprintf(out, room, "read %s", err(errno));
    else snprintf(out, room, "read %zd", r);
  } else if (!strcmp(c, "brecv")) {
    char data[64];
    ssize_t r = recv(kept_udp, data, sizeof data, 0);
    if (r < 0) snprintf(out, room, "recv %s", err(errno));
    else snprintf(out, room, "recv %zd", r);
  } else if (!strcmp(c, "bpoll")) {
    struct pollfd p = {.fd = !strcmp(a, "listen") ? kept_listen : !strcmp(a, "udp") ? kept_udp : kept_tcp, .events = POLLIN};
    int r = poll(&p, 1, -1);
    int e = 0;
    socklen_t l = sizeof e;
    getsockopt(p.fd, SOL_SOCKET, SO_ERROR, &e, &l);
    snprintf(out, room, "poll %d revents %s%s%s so_error %s", r, p.revents & POLLIN ? "IN " : "", p.revents & POLLERR ? "ERR " : "", p.revents & POLLHUP ? "HUP" : "", err(e));
  } else if (!strcmp(c, "close")) {
    int *fd = !strcmp(a, "listen") ? &kept_listen : !strcmp(a, "udp") ? &kept_udp : &kept_tcp;
    int r = close(*fd);
    snprintf(out, room, "close %s", R(r));
    *fd = -1;
  } else if (!strcmp(c, "self")) {
    /* a connection from the program to its own listener */
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    int e = dial(fd, "127.0.0.1", atoi(a));
    snprintf(out, room, "connect %s", e < 0 ? "HUNG" : err(e));
    close(fd);
  } else if (!strcmp(c, "mc")) {
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in me = at("0.0.0.0", n);
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &(int){1}, sizeof(int));
    int r = bind(fd, (void *)&me, sizeof me);
    if (r) { snprintf(out, room, "bind %s", err(errno)); close(fd); return; }
    struct ip_mreq m = {0};
    inet_pton(AF_INET, a, &m.imr_multiaddr);
    r = setsockopt(fd, IPPROTO_IP, IP_ADD_MEMBERSHIP, &m, sizeof m);
    char first[32];
    snprintf(first, sizeof first, "%s", R(r));
    struct sockaddr_in to = at(a, n);
    ssize_t w = sendto(fd, "group", 5, 0, (void *)&to, sizeof to);
    snprintf(out, room, "join %s send %s", first, R(w < 0));
    close(fd);
  } else if (!strcmp(c, "name")) {
    struct addrinfo hints = {.ai_family = AF_INET, .ai_socktype = SOCK_STREAM}, *found;
    int r = getaddrinfo(a, NULL, &hints, &found);
    if (r) snprintf(out, room, "gai %d %s%s%s", r, gai_strerror(r), r == EAI_SYSTEM ? " " : "", r == EAI_SYSTEM ? err(errno) : "");
    else {
      char text[64];
      inet_ntop(AF_INET, &((struct sockaddr_in *)found->ai_addr)->sin_addr, text, sizeof text);
      snprintf(out, room, "gai ok %s", text);
      freeaddrinfo(found);
    }
  } else if (!strcmp(c, "ghbn")) {
    struct hostent *h = gethostbyname(a);
    snprintf(out, room, h ? "ghbn ok" : "ghbn h_errno %d", h_errno);
  } else if (!strcmp(c, "rname")) {
    struct sockaddr_in s = at(a, 80);
    char host[256];
    int r = getnameinfo((void *)&s, sizeof s, host, sizeof host, NULL, 0, NI_NAMEREQD);
    if (r) snprintf(out, room, "gni %d %s", r, gai_strerror(r));
    if (!r) snprintf(out, room, "gni ok %s", host);
  } else if (!strcmp(c, "resq")) {
    unsigned char answer[512];
    int r = res_query(a, 1, n ? n : 1, answer, sizeof answer);
    snprintf(out, room, r < 0 ? "res_query h_errno %d errno %s" : "res_query ok", h_errno, err(errno));
  } else if (!strcmp(c, "ifs")) {
    struct ifaddrs *list, *i;
    if (getifaddrs(&list)) { snprintf(out, room, "getifaddrs %s", err(errno)); return; }
    size_t used = snprintf(out, room, "ifs");
    for (i = list; i; i = i->ifa_next) {
      if (!i->ifa_addr || i->ifa_addr->sa_family != AF_INET) continue;
      char text[64];
      inet_ntop(AF_INET, &((struct sockaddr_in *)i->ifa_addr)->sin_addr, text, sizeof text);
      used += snprintf(out + used, used < room ? room - used : 0, " %s=%s", i->ifa_name, text);
    }
    freeifaddrs(list);
  } else if (!strcmp(c, "raw")) {
    int fd = socket(AF_INET, SOCK_RAW, IPPROTO_ICMP);
    snprintf(out, room, "socket %s", R(fd < 0));
  } else if (!strcmp(c, "write")) {
    int fd = open(a, O_CREAT | O_WRONLY | O_TRUNC, 0644);
    if (fd < 0) { snprintf(out, room, "open %s", err(errno)); return; }
    static char block[65536];
    memset(block, 'w', sizeof block);
    long left = n ? n : 5, done = 0;
    while (left) {
      ssize_t w = write(fd, block, left < (long)sizeof block ? left : (long)sizeof block);
      if (w <= 0) break;
      left -= w, done += w;
    }
    const char *e = R(left != 0);
    char first[32];
    snprintf(first, sizeof first, "%s", e);
    int s = fsync(fd);
    char second[32];
    snprintf(second, sizeof second, "%s", R(s));
    int cl = close(fd);
    snprintf(out, room, "write %ld %s fsync %s close %s", done, first, second, R(cl));
  } else if (!strcmp(c, "read")) {
    int fd = open(a, O_RDONLY);
    if (fd < 0) { snprintf(out, room, "open %s", err(errno)); return; }
    char data[64];
    ssize_t r = read(fd, data, 40);
    if (r < 0) snprintf(out, room, "read %s", err(errno));
    else { data[r] = 0; data[strcspn(data, "\n")] = 0; snprintf(out, room, "read %zd %s", r, data); }
    close(fd);
  } else if (!strcmp(c, "stat")) {
    struct stat s;
    int r = stat(a, &s);
    if (r) snprintf(out, room, "stat %s", err(errno));
    else snprintf(out, room, "stat ok %s %lld", S_ISDIR(s.st_mode) ? "dir" : S_ISLNK(s.st_mode) ? "link" : "file", (long long)s.st_size);
  } else if (!strcmp(c, "ls")) {
    DIR *d = opendir(a);
    if (!d) { snprintf(out, room, "opendir %s", err(errno)); return; }
    size_t used = snprintf(out, room, "ls");
    struct dirent *e;
    int k = 0;
    while ((e = readdir(d)) && k < 40)
      if (strcmp(e->d_name, ".") && strcmp(e->d_name, "..")) used += snprintf(out + used, used < room ? room - used : 0, " %s", e->d_name), k++;
    closedir(d);
  } else if (!strcmp(c, "mkdir")) { int r = mkdir(a, 0755); snprintf(out, room, "mkdir %s", R(r)); }
  else if (!strcmp(c, "rm")) { int r = remove(a); snprintf(out, room, "remove %s", R(r)); }
  else if (!strcmp(c, "mv")) { int r = rename(a, b); snprintf(out, room, "rename %s", R(r)); }
  else if (!strcmp(c, "symlink")) { int r = symlink(a, b); snprintf(out, room, "symlink %s", R(r)); }
  else if (!strcmp(c, "link")) { int r = link(a, b); snprintf(out, room, "link %s", R(r)); }
  else if (!strcmp(c, "rmdir")) { int r = rmdir(a); snprintf(out, room, "rmdir %s", R(r)); }
  else if (!strcmp(c, "unlink")) { int r = unlink(a); snprintf(out, room, "unlink %s", R(r)); }
  else if (!strcmp(c, "chmod")) { int r = chmod(a, 0700); snprintf(out, room, "chmod %s", R(r)); }
  else if (!strcmp(c, "touch")) { int r = utimensat(AT_FDCWD, a, NULL, 0); snprintf(out, room, "utimensat %s", R(r)); }
  else if (!strcmp(c, "sockfile")) {
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    struct sockaddr_un me = {.sun_family = AF_UNIX};
    snprintf(me.sun_path, sizeof me.sun_path, "%s", a);
    int r = bind(fd, (void *)&me, sizeof me);
    snprintf(out, room, "bind %s", R(r));
    close(fd);
  }
  else if (!strcmp(c, "mkfifo")) { int r = mkfifo(a, 0600); snprintf(out, room, "mkfifo %s", R(r)); }
  else if (!strcmp(c, "excl") || !strcmp(c, "rdwr")) {
    int fd = open(a, c[0] == 'e' ? O_CREAT | O_EXCL | O_WRONLY : O_RDWR, 0644);
    snprintf(out, room, "open %s", R(fd < 0));
    if (fd >= 0) close(fd);
  } else if (!strcmp(c, "trunc")) { int r = truncate(a, atoll(b)); snprintf(out, room, "truncate %s", R(r)); }
  else if (!strcmp(c, "ftrunc")) {
    int fd = open(a, O_CREAT | O_RDWR, 0644);
    int r = fd < 0 ? -1 : ftruncate(fd, atoll(b));
    snprintf(out, room, "ftruncate %s", R(r));
    if (fd >= 0) { r = fsync(fd); size_t l = strlen(out); snprintf(out + l, room - l, " fsync %s", R(r)); r = close(fd); l = strlen(out); snprintf(out + l, room - l, " close %s", R(r)); }
  } else if (!strcmp(c, "fallocate")) {
    int fd = open(a, O_CREAT | O_RDWR, 0644);
    int r = fd < 0 ? errno : posix_fallocate(fd, 0, atoll(b));
    snprintf(out, room, "fallocate %s", err(r));
    if (fd >= 0) close(fd);
  } else if (!strcmp(c, "mmap")) {
    int fd = open(a, O_CREAT | O_RDWR, 0644);
    if (fd < 0) { snprintf(out, room, "open %s", err(errno)); return; }
    long size = n;
    int r = ftruncate(fd, size);
    if (r) { snprintf(out, room, "ftruncate %s", err(errno)); close(fd); return; }
    char *m = mmap(NULL, size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    if (m == MAP_FAILED) { snprintf(out, room, "mmap %s", err(errno)); close(fd); return; }
    memset(m, 'm', size);
    r = msync(m, size, MS_SYNC);
    char first[32];
    snprintf(first, sizeof first, "%s", R(r));
    r = munmap(m, size);
    char second[32];
    snprintf(second, sizeof second, "%s", R(r));
    r = close(fd);
    snprintf(out, room, "msync %s munmap %s close %s", first, second, R(r));
  } else if (!strcmp(c, "fopen")) {
    kept_file = open(a, O_CREAT | O_RDWR, 0644);
    snprintf(out, room, "open %s", R(kept_file < 0));
  } else if (!strcmp(c, "fw")) {
    ssize_t w = write(kept_file, "again\n", 6);
    char first[32];
    snprintf(first, sizeof first, "%s", R(w < 0));
    int r = fsync(kept_file);
    snprintf(out, room, "write %s fsync %s", first, R(r));
  } else if (!strcmp(c, "fr")) {
    char data[64];
    ssize_t r = pread(kept_file, data, 40, 0);
    if (r < 0) snprintf(out, room, "read %s", err(errno));
    else { data[r] = 0; data[strcspn(data, "\n")] = 0; snprintf(out, room, "read %zd %s", r, data); }
  } else if (!strcmp(c, "fclose")) { int r = close(kept_file); snprintf(out, room, "close %s", R(r)); }
  else if (!strcmp(c, "cwd")) { int r = chdir(a); char where[512]; snprintf(out, room, "chdir %s now %s", R(r), getcwd(where, sizeof where) ? where : err(errno)); }
  else if (!strcmp(c, "thread")) {
    struct job j = {argc - 1, argv + 1, out, room};
    pthread_t t;
    pthread_create(&t, NULL, in_thread, &j);
    pthread_join(t, NULL);
  } else if (!strcmp(c, "fork")) {
#ifndef FORKING
    snprintf(out, room, "no fork in this build");
#else
    int pipes[2];
    pipe(pipes);
    pid_t pid = fork();
    if (pid == 0) {
      command(argc - 1, argv + 1, out, room);
      write(pipes[1], out, strlen(out));
      _exit(0);
    }
    close(pipes[1]);
    if (pid < 0) { snprintf(out, room, "fork %s", err(errno)); return; }
    ssize_t got = read(pipes[0], out, room - 1);
    out[got > 0 ? got : 0] = 0;
    close(pipes[0]);
    waitpid(pid, NULL, 0);
#endif
  } else if (!strcmp(c, "spawn")) {
    /* this program again, its own command as arguments */
    pid_t pid;
    char *args[8] = {"wasix-grants", "once"};
    for (int i = 1; i < argc && i < 6; i++) args[i + 1] = argv[i];
    int r = posix_spawn(&pid, "/bin/main.wasm", NULL, NULL, args, environ);
    if (r) { snprintf(out, room, "posix_spawn %s", err(r)); return; }
    int status;
    waitpid(pid, &status, 0);
    snprintf(out, room, " ended %d", status);
  } else snprintf(out, room, "unknown command");
}

int main(int argc, char **argv) {
  static char out[4096];
  setvbuf(stdout, NULL, _IONBF, 0);
  if (argc > 2 && !strcmp(argv[1], "once")) {
    command(argc - 2, argv + 2, out, sizeof out);
    printf("child: %s", out);
    return 0;
  }
  char line[1024];
  printf("ready\n");
  while (fgets(line, sizeof line, stdin)) {
    char *words[8];
    int n = 0;
    for (char *w = strtok(line, " \n"); w && n < 8; w = strtok(NULL, " \n")) words[n++] = w;
    if (!n) continue;
    out[0] = 0;
    if (!strcmp(words[0], "bg")) {
      static struct job j;
      static char copy[8][64], *args[8], later[4096];
      for (int i = 1; i < n; i++) snprintf(copy[i - 1], 64, "%s", words[i]), args[i - 1] = copy[i - 1];
      j = (struct job){n - 1, args, later, sizeof later};
      printf("started\n");
      pthread_t t;
      pthread_create(&t, NULL, in_background, &j);
      pthread_detach(t);
      continue;
    }
    command(n, words, out, sizeof out);
    printf("%s\n", out);
  }
  return 0;
}
