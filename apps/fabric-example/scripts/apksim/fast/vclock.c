// LD_PRELOAD virtual clock for the apksim engine process.
//
// Page mode (VCLOCK_FILE): unchanged from frontend/vclock. A 4 KiB control file shared with
// vclockctl.py holds pause/step/resume state; CLOCK_MONOTONIC/BOOTTIME reads, clock_nanosleep and
// timerfd deadlines follow it.
//
// Max mode (VCLOCK_MODE=max, only in the re-executed apksim_engine): virtual time is frozen and only
// a controller thread inside the process moves it. Every timed wait of the app is turned into a
// virtual deadline plus an untimed kernel wait that the controller can end. Every wait entered
// through this library is recorded, and the calls that can end one (futex and condition variable
// wakes, writes to eventfds, pipes and socket pairs) mark its waiter woken. The controller jumps to
// the earliest deadline when no thread can run (see quiescent_target).
//
// Skip mode (VCLOCK_MODE=skip): the same waits and bookkeeping, but virtual time is real
// CLOCK_MONOTONIC plus an offset, so it runs at real speed while any thread works. The controller
// ends timed waits as their deadlines arrive in real time, and when no thread can run it raises the
// offset so that the earliest deadline arrives now. No skip happens while an HTTP request to another
// process waits for its reply.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/futex.h>
#include <poll.h>
#include <pthread.h>
#include <sched.h>
#include <semaphore.h>
#include <signal.h>
#include <stdarg.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/epoll.h>
#include <sys/eventfd.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <sys/timerfd.h>
#include <sys/uio.h>
#include <time.h>
#include <unistd.h>

#define NONE INT64_MAX
#define MS 1000000LL
#define SEC 1000000000LL

static int64_t ns(const struct timespec *t) { return t->tv_sec * SEC + t->tv_nsec; }
static struct timespec ts(int64_t n) { return (struct timespec){n / SEC, n % SEC}; }

// ---------------------------------------------------------------------------------------------
// Real functions

static int (*real_clock_gettime)(clockid_t, struct timespec *);
static int (*real_clock_nanosleep)(clockid_t, int, const struct timespec *, struct timespec *);
static int (*real_nanosleep)(const struct timespec *, struct timespec *);
static int (*real_usleep)(useconds_t);
static unsigned (*real_sleep)(unsigned);
static int (*real_gettimeofday)(struct timeval *, void *);
static time_t (*real_time)(time_t *);
static int (*real_timerfd_create)(int, int);
static int (*real_timerfd_settime)(int, int, const struct itimerspec *, struct itimerspec *);
static int (*real_timerfd_gettime)(int, struct itimerspec *);
static int (*real_epoll_pwait)(int, struct epoll_event *, int, int, const sigset_t *);
static int (*real_epoll_pwait2)(int, struct epoll_event *, int, const struct timespec *, const sigset_t *);
static int (*real_ppoll)(struct pollfd *, nfds_t, const struct timespec *, const sigset_t *);
static long (*real_syscall)(long, ...);
static int (*real_cond_wait)(pthread_cond_t *, pthread_mutex_t *);
static int (*real_cond_timedwait)(pthread_cond_t *, pthread_mutex_t *, const struct timespec *);
static int (*real_cond_clockwait)(pthread_cond_t *, pthread_mutex_t *, clockid_t, const struct timespec *);
static int (*real_cond_signal)(pthread_cond_t *);
static int (*real_cond_broadcast)(pthread_cond_t *);
static int (*real_cond_destroy)(pthread_cond_t *);
static int (*real_sem_timedwait)(sem_t *, const struct timespec *);
static int (*real_sem_clockwait)(sem_t *, clockid_t, const struct timespec *);
static int (*real_mutex_timedlock)(pthread_mutex_t *, const struct timespec *);
static int (*real_mutex_clocklock)(pthread_mutex_t *, clockid_t, const struct timespec *);
static int (*real_select)(int, fd_set *, fd_set *, fd_set *, struct timeval *);
static int (*real_pselect)(int, fd_set *, fd_set *, fd_set *, const struct timespec *, const sigset_t *);
static int (*real_epoll_ctl)(int, int, int, struct epoll_event *);
static int (*real_epoll_create1)(int);
static int (*real_eventfd)(unsigned, int);
static int (*real_pipe2)(int[2], int);
static int (*real_socketpair)(int, int, int, int[2]);
static int (*real_socket)(int, int, int);
static int (*real_accept4)(int, struct sockaddr *, socklen_t *, int);
static int (*real_dup)(int);
static int (*real_dup3)(int, int, int);
static int (*real_fcntl)(int, int, ...);
static int (*real_close)(int);
static int (*real_shutdown)(int, int);
static ssize_t (*real_write)(int, const void *, size_t);
static ssize_t (*real_writev)(int, const struct iovec *, int);
static ssize_t (*real_sendto)(int, const void *, size_t, int, const struct sockaddr *, socklen_t);
static ssize_t (*real_sendmsg)(int, const struct msghdr *, int);
static ssize_t (*real_read)(int, void *, size_t);
static ssize_t (*real_recvfrom)(int, void *, size_t, int, struct sockaddr *, socklen_t *);
static ssize_t (*real_recvmsg)(int, struct msghdr *, int);
static int (*real_sigtimedwait)(const sigset_t *, siginfo_t *, const struct timespec *);
static int (*real_sigwait)(const sigset_t *, int *);

static void *(*real_dlsym)(void *, const char *);

static void resolve_reals(void) {
  if (real_clock_gettime) return;
  // dlsym itself is interposed below; dlvsym is not.
  real_dlsym = dlvsym(RTLD_NEXT, "dlsym", "GLIBC_2.34");
  if (!real_dlsym) real_dlsym = dlvsym(RTLD_NEXT, "dlsym", "GLIBC_2.2.5");
#define R(var, name) var = real_dlsym(RTLD_NEXT, name)
  R(real_clock_nanosleep, "clock_nanosleep");
  R(real_nanosleep, "nanosleep");
  R(real_usleep, "usleep");
  R(real_sleep, "sleep");
  R(real_gettimeofday, "gettimeofday");
  R(real_time, "time");
  R(real_timerfd_create, "timerfd_create");
  R(real_timerfd_settime, "timerfd_settime");
  R(real_timerfd_gettime, "timerfd_gettime");
  R(real_epoll_pwait, "epoll_pwait");
  R(real_epoll_pwait2, "epoll_pwait2");
  R(real_ppoll, "ppoll");
  R(real_syscall, "syscall");
  R(real_cond_wait, "pthread_cond_wait");
  R(real_cond_timedwait, "pthread_cond_timedwait");
  R(real_cond_clockwait, "pthread_cond_clockwait");
  R(real_cond_signal, "pthread_cond_signal");
  R(real_cond_broadcast, "pthread_cond_broadcast");
  R(real_cond_destroy, "pthread_cond_destroy");
  R(real_sem_timedwait, "sem_timedwait");
  R(real_sem_clockwait, "sem_clockwait");
  R(real_mutex_timedlock, "pthread_mutex_timedlock");
  R(real_mutex_clocklock, "pthread_mutex_clocklock");
  R(real_select, "select");
  R(real_pselect, "pselect");
  R(real_epoll_ctl, "epoll_ctl");
  R(real_epoll_create1, "epoll_create1");
  R(real_eventfd, "eventfd");
  R(real_pipe2, "pipe2");
  R(real_socketpair, "socketpair");
  R(real_socket, "socket");
  R(real_accept4, "accept4");
  R(real_dup, "dup");
  R(real_dup3, "dup3");
  R(real_fcntl, "fcntl");
  R(real_close, "close");
  R(real_shutdown, "shutdown");
  R(real_write, "write");
  R(real_writev, "writev");
  R(real_sendto, "sendto");
  R(real_sendmsg, "sendmsg");
  R(real_read, "read");
  R(real_recvfrom, "recvfrom");
  R(real_recvmsg, "recvmsg");
  R(real_sigtimedwait, "sigtimedwait");
  R(real_sigwait, "sigwait");
  R(real_clock_gettime, "clock_gettime");
#undef R
}

#define REAL(fn) (resolve_reals(), real_##fn)

static long raw_futex(void *addr, int op, uint32_t val, const struct timespec *t) {
  return REAL(syscall)(SYS_futex, addr, op, val, t, NULL, 0);
}

static int64_t real_now(clockid_t c) {
  struct timespec t;
  REAL(clock_gettime)(c, &t);
  return ns(&t);
}

// ---------------------------------------------------------------------------------------------
// Page mode (frontend/vclock behaviour)

struct control {
  _Atomic uint32_t seq;   // odd while the controller writes
  _Atomic uint32_t wake;  // bumped after every change; futex word
  uint32_t paused;
  uint32_t pad;
  int64_t vp;   // virtual monotonic ns while paused
  int64_t lag;  // real - virtual while running
};

struct page_state { int paused; int64_t vp, lag; };

static struct control *ctl;

static struct page_state read_page(void) {
  struct page_state s;
  for (;;) {
    uint32_t a = atomic_load(&ctl->seq);
    if (a & 1) continue;
    s.paused = ctl->paused;
    s.vp = ctl->vp;
    s.lag = ctl->lag;
    if (atomic_load(&ctl->seq) == a) return s;
  }
}

static int64_t page_mono(struct page_state s) { return s.paused ? s.vp : real_now(CLOCK_MONOTONIC) - s.lag; }

// ---------------------------------------------------------------------------------------------
// Mode and virtual time

enum { MODE_OFF, MODE_PAGE, MODE_MAX };
static int mode;

static _Atomic int64_t vnow;           // max mode: virtual CLOCK_MONOTONIC
static int skip;                       // skip mode (a variant of MODE_MAX)
static _Atomic int64_t skipped;        // skip mode: virtual - real CLOCK_MONOTONIC, only grows
static int64_t off_boot, off_real, off_tai;  // clock - CLOCK_MONOTONIC at start

static int is_mono(clockid_t c) {
  return c == CLOCK_MONOTONIC || c == CLOCK_MONOTONIC_RAW || c == CLOCK_MONOTONIC_COARSE ||
         c == CLOCK_BOOTTIME || c == CLOCK_BOOTTIME_ALARM;
}
static int is_real(clockid_t c) {
  return c == CLOCK_REALTIME || c == CLOCK_REALTIME_COARSE || c == CLOCK_REALTIME_ALARM || c == CLOCK_TAI;
}
static int is_virtual(clockid_t c) { return mode == MODE_MAX ? is_mono(c) || is_real(c) : is_mono(c); }
static int64_t clock_offset(clockid_t c) {
  if (c == CLOCK_BOOTTIME || c == CLOCK_BOOTTIME_ALARM) return off_boot;
  if (c == CLOCK_TAI) return off_tai;
  if (is_real(c)) return off_real;
  return 0;
}
// Converts an absolute time on clock c to virtual CLOCK_MONOTONIC.
static int64_t to_vmono(clockid_t c, int64_t t) { return t - clock_offset(c); }
static int64_t vtime(void) { return skip ? real_now(CLOCK_MONOTONIC) + atomic_load(&skipped) : atomic_load(&vnow); }

// Max mode: clock reads return strictly increasing values: each read observes at least read_step past
// the previous one (any thread), so work queued in sequence gets distinct timestamps even while the
// cursor stands still (React Native's RuntimeScheduler orders equal expiration times arbitrarily).
// The lead over the cursor is capped so reads alone cannot stand in for polling credit. In skip mode
// the real clock already moves between sequential reads.
static _Atomic int64_t observed;
static int64_t read_step = 1, read_lead_cap = MS;
static int64_t read_virtual(void) {
  int64_t v = vtime();
  if (skip) return v;
  int64_t o = atomic_load_explicit(&observed, memory_order_relaxed);
  for (;;) {
    int64_t n = o + read_step;
    if (n < v) n = v;
    if (n > v + read_lead_cap) n = v + read_lead_cap;
    if (n == o || atomic_compare_exchange_weak(&observed, &o, n)) return n;
  }
}

// ---------------------------------------------------------------------------------------------
// Per-thread slots (max mode)

enum { WAIT_WORD = 1, WAIT_EVENTFD = 2, WAIT_COND = 3 };  // how the controller ends a timed wait
enum { RUNNING, WAITING, WOKEN };                          // waiter state
enum { ON_NOTHING, ON_FUTEX, ON_COND, ON_EPOLL, ON_POLL, ON_SIGNAL };  // what else can end a wait

struct slot {
  _Atomic int tid;                // 0 = free
  _Atomic uint32_t word;          // bumped by the controller to end a WAIT_WORD wait
  _Atomic int64_t deadline;       // virtual CLOCK_MONOTONIC, NONE outside timed waits
  _Atomic int kind;
  _Atomic uint32_t delivered;     // seq of the last wait whose deadline the controller ended
  pthread_cond_t *cond;           // WAIT_COND, guarded by cond_lock
  pthread_mutex_t *mutex;
  int eventfd, epoll;             // lazily created, kept with the slot (the controller may still write eventfd)
  int epoll_target;               // user epoll fd registered in epoll
  _Atomic uint64_t reads, reads_at_wait;    // clock reads
  _Atomic uint64_t signals, signals_at_wait;  // condition signals
};

// What a slot's thread waits on, apart from the slots so that wakers scan a dense array.
#define POLL_FDS 8
struct waiter {
  _Atomic int state;
  _Atomic int on;
  _Atomic uintptr_t object;  // futex word, condition variable or epoll fd
  _Atomic int nfds;          // ON_POLL: entries of fds, -1 when the set did not fit
  _Atomic int fds[POLL_FDS];
  _Atomic int external;      // the wait can be ended from outside the process
  _Atomic uint32_t seq;      // bumped on every wait entry
};

#define MAX_SLOTS 4096
static struct slot slots[MAX_SLOTS];
static struct waiter waiters[MAX_SLOTS];
static _Atomic int slot_count;  // high-water mark
static __thread struct slot *me __attribute__((tls_model("initial-exec")));
static pthread_key_t slot_key;
static pthread_mutex_t cond_lock = PTHREAD_MUTEX_INITIALIZER;

static _Atomic uint32_t hint;  // futex word the controller sleeps on
static _Atomic int controller_sleeping;
static _Atomic int64_t wake_at = NONE;  // skip mode: virtual time the sleeping controller wakes at
static int controller_tid;

// Bumped by every waiter state change. Unchanged over a controller scan means that every waiter
// state the scan read held for the whole scan.
static _Atomic uint64_t epoch;
static _Atomic int running;  // slots in state RUNNING
static _Atomic int parked;   // RUNNING slots the controller last found blocked outside the library, plus pollers

static struct waiter *waiter_of(struct slot *s) { return &waiters[s - slots]; }

static void kick_controller(void) {
  atomic_fetch_add(&hint, 1);
  if (atomic_load(&controller_sleeping)) raw_futex(&hint, FUTEX_WAKE_PRIVATE, 1, NULL);
}

static void free_slot(void *p) {
  struct slot *s = p;
  if (s->epoll > 0 && s->epoll_target >= 0) REAL(epoll_ctl)(s->epoll, EPOLL_CTL_DEL, s->epoll_target, NULL);
  s->epoll_target = -1;
  atomic_store(&s->deadline, NONE);
  atomic_store(&s->tid, 0);
  atomic_fetch_sub(&running, 1);
  atomic_fetch_add(&epoch, 1);
  me = NULL;
}

static struct slot *get_slot(void) {
  if (me) return me;
  int tid = gettid();
  int n = atomic_load(&slot_count);
  for (int i = 0; i < MAX_SLOTS; i++) {
    int expect = 0;
    if (atomic_load(&slots[i].tid) == 0 && atomic_compare_exchange_strong(&slots[i].tid, &expect, tid)) {
      struct slot *s = &slots[i];
      atomic_store(&s->deadline, NONE);
      atomic_store(&s->kind, 0);
      s->epoll_target = -1;
      atomic_store(&s->reads_at_wait, atomic_load(&s->reads));
      atomic_store(&s->signals_at_wait, atomic_load(&s->signals));
      atomic_store(&waiters[i].state, RUNNING);
      atomic_fetch_add(&running, 1);
      atomic_fetch_add(&epoch, 1);
      while (i >= n && !atomic_compare_exchange_weak(&slot_count, &n, i + 1)) {}
      me = s;
      pthread_setspecific(slot_key, s);
      return s;
    }
  }
  return NULL;
}

static inline void bump(_Atomic uint64_t *c) {
  atomic_store_explicit(c, atomic_load_explicit(c, memory_order_relaxed) + 1, memory_order_relaxed);
}

// ---------------------------------------------------------------------------------------------
// fd table (max mode): which writes can end which waits

// FD_UNKNOWN fds were opened outside the tracked calls; fd_kind looks them up once. FD_STREAM is a pipe,
// FIFO or device that was not created by a tracked call, so the other end may be outside the process.
enum { FD_UNKNOWN, FD_EVENTFD, FD_PIPE, FD_PAIR, FD_SOCKET, FD_TIMER, FD_EPOLL, FD_FILE, FD_STREAM };
#define MAX_FDS 65536
static struct fdinfo {
  _Atomic uint8_t kind;
  _Atomic uint8_t external;  // FD_EPOLL: watches an fd that something outside the process can make ready
  _Atomic uint8_t nonblock;
  _Atomic int peer;          // FD_PIPE write end or FD_PAIR end: fd + 1 of the end that becomes readable
  _Atomic int set;           // epoll fd + 1 watching this fd, -1 when several do
  _Atomic int64_t asked;     // FD_SOCKET: real CLOCK_MONOTONIC of an HTTP request still without a reply, 0 if none
} fds[MAX_FDS];

static int fd_ok(int fd) { return fd >= 0 && fd < MAX_FDS; }

static int fd_kind(int fd) {
  int kind = atomic_load(&fds[fd].kind);
  if (kind != FD_UNKNOWN) return kind;
  struct stat st;
  if (fstat(fd, &st) != 0) return FD_UNKNOWN;
  kind = S_ISSOCK(st.st_mode) ? FD_SOCKET : S_ISFIFO(st.st_mode) || S_ISCHR(st.st_mode) ? FD_STREAM : FD_FILE;
  atomic_store(&fds[fd].nonblock, (REAL(fcntl)(fd, F_GETFL) & O_NONBLOCK) != 0);
  atomic_store(&fds[fd].kind, kind);
  return kind;
}

static int readable_from_outside(int fd) {
  int kind = fd_kind(fd);
  return kind == FD_UNKNOWN || kind == FD_SOCKET || kind == FD_STREAM || (kind == FD_EPOLL && atomic_load(&fds[fd].external));
}

static void track(int fd, int kind, int peer, int nonblock) {
  if (mode != MODE_MAX || !fd_ok(fd)) return;
  atomic_store(&fds[fd].kind, kind);
  atomic_store(&fds[fd].external, 0);
  atomic_store(&fds[fd].nonblock, nonblock != 0);
  atomic_store(&fds[fd].peer, peer + 1);
  atomic_store(&fds[fd].set, 0);
}

static void untrack(int fd) {
  if (mode != MODE_MAX || !fd_ok(fd)) return;
  int peer = atomic_exchange(&fds[fd].peer, 0) - 1;
  if (fd_ok(peer) && atomic_load(&fds[peer].peer) == fd + 1) atomic_store(&fds[peer].peer, 0);
  atomic_store(&fds[fd].kind, FD_UNKNOWN);
  atomic_store(&fds[fd].set, 0);
}

// Whether a read of fd can block for data another thread or process writes.
static int read_may_block(int fd) {
  if (mode != MODE_MAX || !fd_ok(fd)) return 0;
  int kind = fd_kind(fd);
  return kind != FD_FILE && kind != FD_TIMER && kind != FD_EPOLL && kind != FD_UNKNOWN && !atomic_load(&fds[fd].nonblock);
}

// ---------------------------------------------------------------------------------------------
// Waits (max mode). A thread is RUNNING outside waits, WAITING inside a wait entered through this
// library, and WOKEN once something ended its wait but it has not returned yet.

static void reset_poll_credit(struct slot *s) {
  atomic_store_explicit(&s->reads_at_wait, atomic_load_explicit(&s->reads, memory_order_relaxed), memory_order_relaxed);
  atomic_store_explicit(&s->signals_at_wait, atomic_load_explicit(&s->signals, memory_order_relaxed), memory_order_relaxed);
}

static void enter_wait(struct slot *s, int on, uintptr_t object, const struct pollfd *pfds, int nfds) {
  struct waiter *w = waiter_of(s);
  reset_poll_credit(s);
  int external = on == ON_SIGNAL || (on == ON_EPOLL && fd_ok((int)object) && readable_from_outside((int)object));
  if (on == ON_POLL) {
    for (int i = 0; i < nfds && i < POLL_FDS; i++) {
      atomic_store(&w->fds[i], pfds[i].fd);
      external |= fd_ok(pfds[i].fd) && readable_from_outside(pfds[i].fd);
    }
    if (nfds > POLL_FDS) nfds = -1;
  }
  atomic_store(&w->on, on);
  atomic_store(&w->object, object);
  atomic_store(&w->nfds, nfds);
  atomic_store(&w->external, external);
  atomic_fetch_add(&w->seq, 1);
  atomic_store(&w->state, WAITING);
  atomic_fetch_add(&epoch, 1);
  if (atomic_fetch_sub(&running, 1) - 1 <= atomic_load(&parked)) kick_controller();
}

static void leave_wait(struct slot *s) {
  atomic_store(&waiter_of(s)->state, RUNNING);
  atomic_fetch_add(&running, 1);
  atomic_fetch_add(&epoch, 1);
}

// Skip mode: the controller must wake for a deadline earlier than the one it sleeps until.
static void new_deadline(int64_t deadline) {
  if (skip && deadline < atomic_load(&wake_at)) kick_controller();
}

static void begin_wait(struct slot *s, int64_t deadline, int kind, int on, uintptr_t object, const struct pollfd *pfds,
                       int nfds) {
  atomic_store(&s->kind, kind);
  atomic_store(&s->deadline, deadline);
  new_deadline(deadline);
  enter_wait(s, on, object, pfds, nfds);
}

static void end_wait(struct slot *s) {
  atomic_store(&s->deadline, NONE);
  atomic_store(&s->kind, 0);
  leave_wait(s);
}

static void mark_woken(struct waiter *w) {
  int expect = WAITING;
  if (atomic_compare_exchange_strong(&w->state, &expect, WOKEN)) atomic_fetch_add(&epoch, 1);
}

// Called after a wake on object: every thread waiting on it may now be runnable.
static void wake_waiters(int on, uintptr_t object) {
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    struct waiter *w = &waiters[i];
    if (atomic_load(&w->state) == WAITING && atomic_load(&w->on) == on && atomic_load(&w->object) == object) mark_woken(w);
  }
}

static void wake_pollers(int fd) {
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    struct waiter *w = &waiters[i];
    if (atomic_load(&w->state) != WAITING || atomic_load(&w->on) != ON_POLL) continue;
    int k = atomic_load(&w->nfds);
    int hit = k < 0;
    for (int j = 0; j < k && !hit; j++) hit = atomic_load(&w->fds[j]) == fd;
    if (hit) mark_woken(w);
  }
}

// fd may have become readable: wakes its pollers and the waiters of the epoll sets that watch it.
static void wake_fd(int fd) {
  for (int depth = 0; depth < 4 && fd_ok(fd); depth++) {
    wake_pollers(fd);
    int set = atomic_load(&fds[fd].set);
    if (set < 0) {
      int n = atomic_load(&slot_count);
      for (int i = 0; i < n; i++) {
        if (atomic_load(&waiters[i].on) == ON_EPOLL) mark_woken(&waiters[i]);
      }
      return;
    }
    if (!set) return;
    wake_waiters(ON_EPOLL, set - 1);
    fd = set - 1;
  }
}

// After data was written to fd.
static void wrote(int fd) {
  if (mode != MODE_MAX || !fd_ok(fd)) return;
  int peer = atomic_load(&fds[fd].peer) - 1;
  if (peer >= 0) wake_fd(peer);
  else if (atomic_load(&fds[fd].kind) == FD_EVENTFD) wake_fd(fd);
}

static int ensure_eventfd(struct slot *s) {
  if (s->eventfd <= 0) s->eventfd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
  return s->eventfd;
}

static void drain_eventfd(struct slot *s) {
  uint64_t v;
  while (REAL(read)(s->eventfd, &v, sizeof v) == sizeof v) {}
}

// Timed waits longer than this are treated as untimed (Looper waits ~6.9 days between timerfd
// deadlines); jumping days ahead would only fire unrelated watchdogs.
static int64_t huge_timeout = 86400 * SEC;

// Blocks until virtual time reaches deadline. Returns 0, or EINTR when a signal interrupts the wait.
static int wait_word(int64_t deadline) {
  struct slot *s = get_slot();
  if (!s) return EAGAIN;
  begin_wait(s, deadline, WAIT_WORD, ON_NOTHING, 0, NULL, 0);
  int r = 0;
  for (;;) {
    uint32_t seen = atomic_load(&s->word);
    if (vtime() >= deadline) break;
    if (raw_futex(&s->word, FUTEX_WAIT_PRIVATE, seen, NULL) == -1 && errno == EINTR) {
      r = EINTR;
      break;
    }
  }
  end_wait(s);
  return r;
}

// ---------------------------------------------------------------------------------------------
// timerfd table (both modes)

static struct timer {
  uint8_t virtual_clock, armed;
  int clock;
  int64_t deadline;  // page mode: virtual monotonic; max mode: virtual monotonic
  int64_t interval;
} timers[MAX_FDS];
static pthread_mutex_t timers_lock = PTHREAD_MUTEX_INITIALIZER;
static _Atomic int timer_hwm;

// Page mode: arms the kernel timer for a virtual deadline under the current state.
static int page_arm(int fd, int64_t deadline) {
  struct page_state s = read_page();
  struct itimerspec spec = {0};
  if (!s.paused) {
    spec.it_value = ts(deadline + s.lag);
  } else if (s.vp >= deadline) {
    spec.it_value = ts(real_now(CLOCK_MONOTONIC));
    timers[fd].armed = 0;
  } else {
    spec.it_value = ts(real_now(CLOCK_MONOTONIC) + 3600LL * SEC);
  }
  return REAL(timerfd_settime)(fd, TFD_TIMER_ABSTIME, &spec, NULL);
}

// Max mode: makes a due timerfd readable now. Caller holds timers_lock.
static void max_fire(int fd) {
  struct itimerspec spec = {.it_value = {0, 1}};
  if (REAL(timerfd_settime)(fd, TFD_TIMER_ABSTIME, &spec, NULL) != 0) {
    timers[fd].armed = 0;
    return;
  }
  if (timers[fd].interval > 0) {
    int64_t now = vtime();
    while (timers[fd].deadline <= now) timers[fd].deadline += timers[fd].interval;
  } else {
    timers[fd].armed = 0;
  }
  // The hrtimer expires asynchronously; wait until the fd is readable so the woken waiter is
  // runnable before the controller looks for quiescence again.
  struct pollfd p = {fd, POLLIN, 0};
  struct timespec t = {0, MS};
  REAL(ppoll)(&p, 1, &t, NULL);
  wake_fd(fd);
}

// ---------------------------------------------------------------------------------------------
// Logging (max mode)

static int log_fd = -1;
static int64_t start_real, start_v;
static void logf_(const char *fmt, ...) {
  if (log_fd < 0) return;
  char buf[2048];
  struct timespec t;
  REAL(clock_gettime)(CLOCK_REALTIME, &t);
  int n = snprintf(buf, sizeof buf, "%ld.%06ld [%d] v=%.6f ", (long)t.tv_sec, t.tv_nsec / 1000, gettid(),
                   (vtime() - start_v) / 1e9);
  va_list ap;
  va_start(ap, fmt);
  n += vsnprintf(buf + n, sizeof buf - n, fmt, ap);
  va_end(ap);
  if (n > (int)sizeof buf - 2) n = sizeof buf - 2;
  buf[n++] = '\n';
  write(log_fd, buf, n);
}

static _Atomic int unhandled_logged[8];
static void log_unhandled(int which, const char *name) {
  if (mode == MODE_MAX && !atomic_exchange(&unhandled_logged[which], 1)) logf_("unhandled timed wait: %s (real time)", name);
}

// ---------------------------------------------------------------------------------------------
// Outstanding HTTP requests (skip mode). The app races replies of other processes against its own
// timers (a test waits 5 s for a lazy chunk that Metro builds), so no skip happens while an HTTP request
// to another process waits for its reply, for at most hold_budget of real time per request.

enum { HOLD_REPLY, HOLD_BUDGET, HOLD_CLOSE };
static const char *hold_end_names[] = {"reply", "budget", "close"};
static int64_t hold_budget = 20 * SEC;  // 0: no holds
static _Atomic int holds;               // sockets with an outstanding request
static _Atomic int hold_fds;            // only fds below this have held
static _Atomic uint64_t hold_ends[3];
static _Atomic int64_t hold_ns;

static int is_http_request(const char *p, size_t n) {
  static const char *methods[] = {"GET ", "POST ", "PUT ", "HEAD ", "DELETE ", "PATCH ", "OPTIONS "};
  for (size_t i = 0; i < sizeof methods / sizeof *methods; i++) {
    size_t k = strlen(methods[i]);
    if (n > k && !memcmp(p, methods[i], k)) return 1;
  }
  return 0;
}

static int port_of(const struct sockaddr_storage *a) {
  if (a->ss_family == AF_INET) return ntohs(((const struct sockaddr_in *)a)->sin_port);
  if (a->ss_family == AF_INET6) return ntohs(((const struct sockaddr_in6 *)a)->sin6_port);
  return 0;
}

// Whether the peer of an inet socket is another process: no socket of this process uses the peer's port.
static int peer_outside(int fd, struct sockaddr_storage *peer) {
  socklen_t len = sizeof *peer;
  if (getpeername(fd, (struct sockaddr *)peer, &len) != 0 || !port_of(peer)) return 0;
  DIR *d = opendir("/proc/self/fd");
  if (!d) return 0;
  int outside = 1;
  for (struct dirent *e; outside && (e = readdir(d));) {
    struct sockaddr_storage a;
    len = sizeof a;
    if (e->d_name[0] != '.' && getsockname(atoi(e->d_name), (struct sockaddr *)&a, &len) == 0) outside = port_of(&a) != port_of(peer);
  }
  closedir(d);
  return outside;
}

static void hold_request(int fd, const char *buf, size_t n) {
  struct sockaddr_storage peer;
  if (!hold_budget || atomic_load(&fds[fd].asked) || !is_http_request(buf, n) || !peer_outside(fd, &peer)) return;
  int64_t none = 0;
  if (!atomic_compare_exchange_strong(&fds[fd].asked, &none, real_now(CLOCK_MONOTONIC))) return;
  atomic_fetch_add(&holds, 1);
  int top = atomic_load(&hold_fds);
  while (fd >= top && !atomic_compare_exchange_weak(&hold_fds, &top, fd + 1)) {}
  char addr[INET6_ADDRSTRLEN] = "?";
  inet_ntop(peer.ss_family,
            peer.ss_family == AF_INET ? (void *)&((struct sockaddr_in *)&peer)->sin_addr : (void *)&((struct sockaddr_in6 *)&peer)->sin6_addr,
            addr, sizeof addr);
  size_t line = n < 160 ? n : 160;
  const char *eol = memchr(buf, '\r', line);
  if (eol) line = eol - buf;
  logf_("hold: fd %d, request to %s port %d: %.*s", fd, addr, port_of(&peer), (int)line, buf);
}

static void end_hold(int fd, int64_t since, int why) {
  if (!atomic_compare_exchange_strong(&fds[fd].asked, &since, 0)) return;
  atomic_fetch_sub(&holds, 1);
  int64_t held = real_now(CLOCK_MONOTONIC) - since;
  atomic_fetch_add(&hold_ends[why], 1);
  atomic_fetch_add(&hold_ns, held);
  logf_("hold ended by %s: fd %d after %.1f ms", hold_end_names[why], fd, held / 1e6);
}

// After a read of fd returned r: data or the end of the stream answers the request.
static void received(int fd, ssize_t r) {
  int64_t since = skip && r >= 0 && fd_ok(fd) ? atomic_load(&fds[fd].asked) : 0;
  if (since) end_hold(fd, since, r ? HOLD_REPLY : HOLD_CLOSE);
}

// Whether a request is still outstanding, after ending the holds that ran out of budget.
static int holding(void) {
  if (!atomic_load(&holds)) return 0;
  int64_t now = real_now(CLOCK_MONOTONIC);
  int n = atomic_load(&hold_fds);
  for (int fd = 0; fd < n; fd++) {
    int64_t since = atomic_load(&fds[fd].asked);
    if (since && now - since > hold_budget) end_hold(fd, since, HOLD_BUDGET);
  }
  return atomic_load(&holds) > 0;
}

// ---------------------------------------------------------------------------------------------
// Clock reads

static inline void note_read(void) {
  struct slot *s = me ? me : get_slot();
  if (s) bump(&s->reads);
}

int clock_gettime(clockid_t c, struct timespec *out) {
  if (mode == MODE_MAX && is_virtual(c)) {
    note_read();
    *out = ts(read_virtual() + clock_offset(c));
    return 0;
  }
  if (mode == MODE_PAGE && is_mono(c)) {
    *out = ts(page_mono(read_page()) + clock_offset(c));
    return 0;
  }
  return REAL(clock_gettime)(c, out);
}

int gettimeofday(struct timeval *tv, void *tz) {
  if (mode != MODE_MAX) return REAL(gettimeofday)(tv, tz);
  if (tv) {
    note_read();
    int64_t t = read_virtual() + off_real;
    tv->tv_sec = t / SEC;
    tv->tv_usec = (t % SEC) / 1000;
  }
  if (tz) memset(tz, 0, 8);
  return 0;
}

time_t time(time_t *out) {
  if (mode != MODE_MAX) return REAL(time)(out);
  note_read();
  time_t t = (read_virtual() + off_real) / SEC;
  if (out) *out = t;
  return t;
}

// ---------------------------------------------------------------------------------------------
// Sleeps

int clock_nanosleep(clockid_t c, int flags, const struct timespec *req, struct timespec *rem) {
  if (mode == MODE_MAX && is_virtual(c)) {
    int64_t now = vtime();
    int64_t deadline = (flags & TIMER_ABSTIME) ? to_vmono(c, ns(req)) : now + ns(req);
    struct slot *s = get_slot();
    if (s && deadline - now > huge_timeout) {
      enter_wait(s, ON_NOTHING, 0, NULL, 0);
      int r = REAL(clock_nanosleep)(c, flags, req, rem);
      leave_wait(s);
      return r;
    }
    int r = wait_word(deadline);
    if (r == EAGAIN) return REAL(clock_nanosleep)(c, flags, req, rem);
    if (r == EINTR && rem && !(flags & TIMER_ABSTIME)) *rem = ts(deadline - vtime());
    return r;
  }
  if (mode != MODE_PAGE || !is_mono(c)) return REAL(clock_nanosleep)(c, flags, req, rem);
  int64_t offset = clock_offset(c);
  int64_t deadline = (flags & TIMER_ABSTIME) ? ns(req) - offset : page_mono(read_page()) + ns(req);
  for (;;) {
    uint32_t seen = atomic_load(&ctl->wake);
    struct page_state s = read_page();
    if (page_mono(s) >= deadline) return 0;
    if (s.paused) {
      struct timespec t = ts(50 * MS);
      raw_futex(&ctl->wake, FUTEX_WAIT, seen, &t);
    } else {
      struct timespec real_deadline = ts(deadline + s.lag);
      int r = REAL(clock_nanosleep)(CLOCK_MONOTONIC, TIMER_ABSTIME, &real_deadline, NULL);
      if (r == EINTR) return r;
    }
  }
}

int nanosleep(const struct timespec *req, struct timespec *rem) {
  if (mode != MODE_MAX) return REAL(nanosleep)(req, rem);
  int r = clock_nanosleep(CLOCK_MONOTONIC, 0, req, rem);
  if (r) {
    errno = r;
    return -1;
  }
  return 0;
}

int usleep(useconds_t us) {
  if (mode != MODE_MAX) return REAL(usleep)(us);
  struct timespec t = ts((int64_t)us * 1000);
  return nanosleep(&t, NULL);
}

unsigned sleep(unsigned s) {
  if (mode != MODE_MAX) return REAL(sleep)(s);
  struct timespec t = ts((int64_t)s * SEC), rem = {0};
  if (nanosleep(&t, &rem) == 0) return 0;
  return rem.tv_sec;
}

// ---------------------------------------------------------------------------------------------
// timerfd

int timerfd_create(int c, int flags) {
  int fd = REAL(timerfd_create)(c, flags);
  if (fd >= 0 && fd < MAX_FDS) {
    pthread_mutex_lock(&timers_lock);
    timers[fd] = (struct timer){.virtual_clock = mode != MODE_OFF && is_virtual(c), .clock = c};
    track(fd, FD_TIMER, -1, flags & TFD_NONBLOCK);
    int hwm = atomic_load(&timer_hwm);
    while (fd >= hwm && !atomic_compare_exchange_weak(&timer_hwm, &hwm, fd + 1)) {}
    pthread_mutex_unlock(&timers_lock);
  }
  return fd;
}

int timerfd_settime(int fd, int flags, const struct itimerspec *value, struct itimerspec *old) {
  if (mode == MODE_OFF || fd < 0 || fd >= MAX_FDS || !timers[fd].virtual_clock) {
    return REAL(timerfd_settime)(fd, flags, value, old);
  }
  int64_t interval = ns(&value->it_interval);
  if (mode == MODE_PAGE && interval) return REAL(timerfd_settime)(fd, flags, value, old);
  pthread_mutex_lock(&timers_lock);
  if (old) {
    int64_t now = mode == MODE_MAX ? vtime() : page_mono(read_page());
    *old = (struct itimerspec){0};
    if (timers[fd].armed) {
      old->it_value = ts(timers[fd].deadline > now ? timers[fd].deadline - now : 1);
      old->it_interval = ts(timers[fd].interval);
    }
  }
  int r;
  struct itimerspec off = {0};
  if (!value->it_value.tv_sec && !value->it_value.tv_nsec) {
    timers[fd].armed = 0;
    r = REAL(timerfd_settime)(fd, 0, &off, NULL);
  } else if (mode == MODE_PAGE) {
    int64_t deadline = (flags & TFD_TIMER_ABSTIME) ? ns(&value->it_value) - clock_offset(timers[fd].clock)
                                                   : page_mono(read_page()) + ns(&value->it_value);
    timers[fd].armed = 1;
    timers[fd].deadline = deadline;
    r = page_arm(fd, deadline);
  } else {
    int64_t deadline = (flags & TFD_TIMER_ABSTIME) ? to_vmono(timers[fd].clock, ns(&value->it_value))
                                                   : vtime() + ns(&value->it_value);
    timers[fd].armed = 1;
    timers[fd].deadline = deadline;
    timers[fd].interval = interval;
    r = REAL(timerfd_settime)(fd, 0, &off, NULL);
    if (r == 0 && deadline <= vtime()) max_fire(fd);
    else new_deadline(deadline);
  }
  pthread_mutex_unlock(&timers_lock);
  return r;
}

int timerfd_gettime(int fd, struct itimerspec *cur) {
  if (mode != MODE_MAX || fd < 0 || fd >= MAX_FDS || !timers[fd].virtual_clock) return REAL(timerfd_gettime)(fd, cur);
  pthread_mutex_lock(&timers_lock);
  *cur = (struct itimerspec){0};
  if (timers[fd].armed) {
    int64_t now = vtime();
    cur->it_value = ts(timers[fd].deadline > now ? timers[fd].deadline - now : 1);
    cur->it_interval = ts(timers[fd].interval);
  }
  pthread_mutex_unlock(&timers_lock);
  return 0;
}

// ---------------------------------------------------------------------------------------------
// epoll / poll: the thread's eventfd joins the wait; the controller writes it at the deadline.

static int virtual_epoll(int epfd, struct epoll_event *events, int max, int64_t deadline, const sigset_t *mask) {
  struct slot *s = get_slot();
  if (!s || ensure_eventfd(s) < 0) return -2;
  if (s->epoll <= 0) {
    s->epoll = REAL(epoll_create1)(EPOLL_CLOEXEC);
    struct epoll_event e = {.events = EPOLLIN, .data.u64 = 0};
    REAL(epoll_ctl)(s->epoll, EPOLL_CTL_ADD, s->eventfd, &e);
  }
  if (s->epoll_target != epfd && s->epoll_target >= 0) REAL(epoll_ctl)(s->epoll, EPOLL_CTL_DEL, s->epoll_target, NULL);
  s->epoll_target = epfd;
  struct epoll_event e = {.events = EPOLLIN, .data.u64 = 1};
  if (REAL(epoll_ctl)(s->epoll, EPOLL_CTL_ADD, epfd, &e) != 0 && errno != EEXIST) return -2;
  drain_eventfd(s);
  begin_wait(s, deadline, WAIT_EVENTFD, ON_EPOLL, epfd, NULL, 0);
  int r;
  for (;;) {
    r = REAL(epoll_pwait)(epfd, events, max, 0, NULL);
    if (r != 0 || vtime() >= deadline) break;
    struct epoll_event got[2];
    int n = REAL(epoll_pwait)(s->epoll, got, 2, -1, mask);
    if (n < 0) {
      r = -1;
      break;
    }
    for (int i = 0; i < n; i++) {
      if (got[i].data.u64 == 0) drain_eventfd(s);
    }
  }
  int saved = errno;
  end_wait(s);
  errno = saved;
  return r;
}

static int untimed_epoll(int epfd, struct epoll_event *events, int max, const sigset_t *mask) {
  struct slot *s = get_slot();
  if (!s) return REAL(epoll_pwait)(epfd, events, max, -1, mask);
  enter_wait(s, ON_EPOLL, epfd, NULL, 0);
  int r = REAL(epoll_pwait)(epfd, events, max, -1, mask);
  int saved = errno;
  leave_wait(s);
  errno = saved;
  return r;
}

int epoll_pwait(int epfd, struct epoll_event *events, int max, int timeout, const sigset_t *mask) {
  if (mode == MODE_MAX && timeout != 0) {
    if (timeout > 0 && timeout * MS <= huge_timeout) {
      int r = virtual_epoll(epfd, events, max, vtime() + timeout * MS, mask);
      if (r != -2) return r;
    } else {
      return untimed_epoll(epfd, events, max, mask);
    }
  }
  return REAL(epoll_pwait)(epfd, events, max, timeout, mask);
}

int epoll_wait(int epfd, struct epoll_event *events, int max, int timeout) {
  return epoll_pwait(epfd, events, max, timeout, NULL);
}

int epoll_pwait2(int epfd, struct epoll_event *events, int max, const struct timespec *timeout, const sigset_t *mask) {
  if (mode == MODE_MAX && (!timeout || ns(timeout) != 0)) {
    if (timeout && ns(timeout) <= huge_timeout) {
      int r = virtual_epoll(epfd, events, max, vtime() + ns(timeout), mask);
      if (r != -2) return r;
    } else {
      return untimed_epoll(epfd, events, max, mask);
    }
  }
  return REAL(epoll_pwait2)(epfd, events, max, timeout, mask);
}

static int virtual_poll(struct pollfd *fds_, nfds_t n, int64_t deadline, const sigset_t *mask) {
  struct slot *s = get_slot();
  if (!s || ensure_eventfd(s) < 0 || n > 1024) return -2;
  struct pollfd all[n + 1];
  memcpy(all, fds_, n * sizeof *fds_);
  all[n] = (struct pollfd){s->eventfd, POLLIN, 0};
  drain_eventfd(s);
  begin_wait(s, deadline, WAIT_EVENTFD, ON_POLL, 0, fds_, n);
  int r;
  for (;;) {
    struct timespec zero = {0};
    int ready = vtime() >= deadline;
    r = REAL(ppoll)(all, n + 1, ready ? &zero : NULL, mask);
    if (r < 0) break;
    if (all[n].revents) {
      drain_eventfd(s);
      r--;
    }
    if (r > 0 || ready) break;
  }
  int saved = errno;
  end_wait(s);
  for (nfds_t i = 0; i < n; i++) fds_[i].revents = all[i].revents;
  errno = saved;
  return r;
}

int ppoll(struct pollfd *fds_, nfds_t n, const struct timespec *timeout, const sigset_t *mask) {
  if (mode == MODE_MAX && (!timeout || ns(timeout) != 0)) {
    if (timeout && ns(timeout) <= huge_timeout) {
      int r = virtual_poll(fds_, n, vtime() + ns(timeout), mask);
      if (r != -2) return r;
    } else {
      struct slot *s = get_slot();
      if (s) {
        enter_wait(s, ON_POLL, 0, fds_, n);
        int r = REAL(ppoll)(fds_, n, timeout, mask);
        int saved = errno;
        leave_wait(s);
        errno = saved;
        return r;
      }
    }
  }
  return REAL(ppoll)(fds_, n, timeout, mask);
}

int poll(struct pollfd *fds_, nfds_t n, int timeout) {
  if (timeout < 0) return ppoll(fds_, n, NULL, NULL);
  struct timespec t = ts(timeout * MS);
  return ppoll(fds_, n, &t, NULL);
}

int select(int n, fd_set *r, fd_set *w, fd_set *e, struct timeval *t) {
  if (t && (t->tv_sec || t->tv_usec)) log_unhandled(0, "select");
  return REAL(select)(n, r, w, e, t);
}

int pselect(int n, fd_set *r, fd_set *w, fd_set *e, const struct timespec *t, const sigset_t *m) {
  if (t && ns(t)) log_unhandled(1, "pselect");
  return REAL(pselect)(n, r, w, e, t, m);
}

// ---------------------------------------------------------------------------------------------
// fds that can end waits: creation, epoll membership, writes, close.

int eventfd(unsigned initval, int flags) {
  int fd = REAL(eventfd)(initval, flags);
  track(fd, FD_EVENTFD, -1, flags & EFD_NONBLOCK);
  return fd;
}

int pipe2(int p[2], int flags) {
  int r = REAL(pipe2)(p, flags);
  if (r == 0) {
    track(p[0], FD_PIPE, -1, flags & O_NONBLOCK);
    track(p[1], FD_PIPE, p[0], flags & O_NONBLOCK);
  }
  return r;
}

int pipe(int p[2]) { return pipe2(p, 0); }

int socketpair(int domain, int type, int protocol, int sv[2]) {
  int r = REAL(socketpair)(domain, type, protocol, sv);
  if (r == 0) {
    track(sv[0], FD_PAIR, sv[1], type & SOCK_NONBLOCK);
    track(sv[1], FD_PAIR, sv[0], type & SOCK_NONBLOCK);
  }
  return r;
}

int socket(int domain, int type, int protocol) {
  int fd = REAL(socket)(domain, type, protocol);
  track(fd, FD_SOCKET, -1, type & SOCK_NONBLOCK);
  return fd;
}

int accept4(int fd, struct sockaddr *addr, socklen_t *len, int flags) {
  struct slot *s = read_may_block(fd) ? get_slot() : NULL;
  if (s) enter_wait(s, ON_POLL, 0, &(struct pollfd){fd, POLLIN, 0}, 1);
  int r = REAL(accept4)(fd, addr, len, flags);
  int saved = errno;
  if (s) leave_wait(s);
  track(r, FD_SOCKET, -1, flags & SOCK_NONBLOCK);
  errno = saved;
  return r;
}

int accept(int fd, struct sockaddr *addr, socklen_t *len) { return accept4(fd, addr, len, 0); }

// Blocking reads of pipes, socket pairs, sockets and devices wait like a poll of that fd.
ssize_t read(int fd, void *buf, size_t n) {
  struct slot *s = read_may_block(fd) ? get_slot() : NULL;
  if (s) enter_wait(s, ON_POLL, 0, &(struct pollfd){fd, POLLIN, 0}, 1);
  ssize_t r = REAL(read)(fd, buf, n);
  int saved = errno;
  if (s) leave_wait(s);
  received(fd, r);
  errno = saved;
  return r;
}

ssize_t recvfrom(int fd, void *buf, size_t n, int flags, struct sockaddr *addr, socklen_t *len) {
  struct slot *s = !(flags & MSG_DONTWAIT) && read_may_block(fd) ? get_slot() : NULL;
  if (s) enter_wait(s, ON_POLL, 0, &(struct pollfd){fd, POLLIN, 0}, 1);
  ssize_t r = REAL(recvfrom)(fd, buf, n, flags, addr, len);
  int saved = errno;
  if (s) leave_wait(s);
  received(fd, r);
  errno = saved;
  return r;
}

ssize_t recv(int fd, void *buf, size_t n, int flags) { return recvfrom(fd, buf, n, flags, NULL, NULL); }

ssize_t recvmsg(int fd, struct msghdr *msg, int flags) {
  struct slot *s = !(flags & MSG_DONTWAIT) && read_may_block(fd) ? get_slot() : NULL;
  if (s) enter_wait(s, ON_POLL, 0, &(struct pollfd){fd, POLLIN, 0}, 1);
  ssize_t r = REAL(recvmsg)(fd, msg, flags);
  int saved = errno;
  if (s) leave_wait(s);
  received(fd, r);
  errno = saved;
  return r;
}

// Signal waits (ART's Signal Catcher) end only on signals from outside the library.
int sigtimedwait(const sigset_t *set, siginfo_t *info, const struct timespec *t) {
  struct slot *s = mode == MODE_MAX ? get_slot() : NULL;
  if (!s) return REAL(sigtimedwait)(set, info, t);
  enter_wait(s, ON_SIGNAL, 0, NULL, 0);
  int r = REAL(sigtimedwait)(set, info, t);
  int saved = errno;
  leave_wait(s);
  errno = saved;
  return r;
}

int sigwaitinfo(const sigset_t *set, siginfo_t *info) { return sigtimedwait(set, info, NULL); }

int sigwait(const sigset_t *set, int *sig) {
  struct slot *s = mode == MODE_MAX ? get_slot() : NULL;
  if (!s) return REAL(sigwait)(set, sig);
  enter_wait(s, ON_SIGNAL, 0, NULL, 0);
  int r = REAL(sigwait)(set, sig);
  leave_wait(s);
  return r;
}

int epoll_create1(int flags) {
  int fd = REAL(epoll_create1)(flags);
  track(fd, FD_EPOLL, -1, 0);
  return fd;
}

int epoll_create(int size) { return size > 0 ? epoll_create1(0) : (errno = EINVAL, -1); }

int epoll_ctl(int epfd, int op, int fd, struct epoll_event *e) {
  int r = REAL(epoll_ctl)(epfd, op, fd, e);
  if (r != 0 || mode != MODE_MAX || !fd_ok(fd) || !fd_ok(epfd)) return r;
  if (op == EPOLL_CTL_DEL) {
    if (atomic_load(&fds[fd].set) == epfd + 1) atomic_store(&fds[fd].set, 0);
    return r;
  }
  if (op == EPOLL_CTL_ADD) {
    int none = 0;
    if (!atomic_compare_exchange_strong(&fds[fd].set, &none, epfd + 1) && none != epfd + 1) atomic_store(&fds[fd].set, -1);
    if (readable_from_outside(fd) && !atomic_exchange(&fds[epfd].external, 1)) {
      logf_("epoll %d watches fd %d (kind %d) that can be readied from outside the process", epfd, fd,
            atomic_load(&fds[fd].kind));
    }
  }
  wake_fd(epfd);
  return r;
}

static void dup_tracking(int from, int to) {
  if (mode != MODE_MAX || !fd_ok(from) || !fd_ok(to)) return;
  int kind = fd_kind(from);
  track(to, kind, kind == FD_EVENTFD ? from : atomic_load(&fds[from].peer) - 1, atomic_load(&fds[from].nonblock));
}

int dup(int fd) {
  int r = REAL(dup)(fd);
  if (r >= 0) dup_tracking(fd, r);
  return r;
}

int dup3(int fd, int to, int flags) {
  untrack(to);
  int r = REAL(dup3)(fd, to, flags);
  if (r >= 0) dup_tracking(fd, r);
  return r;
}

int dup2(int fd, int to) {
  if (fd == to) return REAL(fcntl)(fd, F_GETFD) < 0 ? -1 : to;
  return dup3(fd, to, 0);
}

int fcntl(int fd, int cmd, ...) {
  va_list ap;
  va_start(ap, cmd);
  long arg = va_arg(ap, long);
  va_end(ap);
  int r = REAL(fcntl)(fd, cmd, arg);
  if (r >= 0 && (cmd == F_DUPFD || cmd == F_DUPFD_CLOEXEC)) dup_tracking(fd, r);
  if (r >= 0 && cmd == F_SETFL && mode == MODE_MAX && fd_ok(fd)) atomic_store(&fds[fd].nonblock, (arg & O_NONBLOCK) != 0);
  return r;
}

int close(int fd) {
  int peer = fd_ok(fd) ? atomic_load(&fds[fd].peer) - 1 : -1;
  int64_t asked = skip && fd_ok(fd) ? atomic_load(&fds[fd].asked) : 0;
  if (asked) end_hold(fd, asked, HOLD_CLOSE);
  untrack(fd);
  int r = REAL(close)(fd);
  // The other end of a pipe or socket pair sees the hangup.
  if (r == 0 && mode == MODE_MAX && peer >= 0) wake_fd(peer);
  return r;
}

int shutdown(int fd, int how) {
  int r = REAL(shutdown)(fd, how);
  if (r == 0) wrote(fd);
  return r;
}

// After data that starts with buf[0..n) was written to fd.
static void sent(int fd, const void *buf, size_t n) {
  wrote(fd);
  if (skip && fd_ok(fd) && atomic_load(&fds[fd].kind) == FD_SOCKET) hold_request(fd, buf, n);
}

ssize_t write(int fd, const void *buf, size_t n) {
  ssize_t r = REAL(write)(fd, buf, n);
  if (r > 0) sent(fd, buf, r);
  return r;
}

int eventfd_write(int fd, eventfd_t value) { return write(fd, &value, sizeof value) == sizeof value ? 0 : -1; }

ssize_t writev(int fd, const struct iovec *iov, int n) {
  ssize_t r = REAL(writev)(fd, iov, n);
  if (r > 0) sent(fd, iov[0].iov_base, iov[0].iov_len);
  return r;
}

ssize_t sendto(int fd, const void *buf, size_t n, int flags, const struct sockaddr *addr, socklen_t len) {
  ssize_t r = REAL(sendto)(fd, buf, n, flags, addr, len);
  if (r > 0) sent(fd, buf, r);
  return r;
}

ssize_t send(int fd, const void *buf, size_t n, int flags) { return sendto(fd, buf, n, flags, NULL, 0); }

ssize_t sendmsg(int fd, const struct msghdr *msg, int flags) {
  ssize_t r = REAL(sendmsg)(fd, msg, flags);
  if (r > 0) sent(fd, msg->msg_iov[0].iov_base, msg->msg_iov[0].iov_len);
  return r;
}

// ---------------------------------------------------------------------------------------------
// futex through syscall(): ART (Object.wait, park, sleep), Rust std, bionic semaphores.

#ifndef SYS_futex_waitv
#define SYS_futex_waitv 449
#endif
struct futex_waitv_ {
  uint64_t val, uaddr;
  uint32_t flags, reserved;
};

static long virtual_futex(uint32_t *uaddr, int op, uint32_t val, int64_t deadline) {
  struct slot *s = get_slot();
  if (!s) return -2;
  int private = op & FUTEX_PRIVATE_FLAG;
  begin_wait(s, deadline, WAIT_WORD, ON_FUTEX, (uintptr_t)uaddr, NULL, 0);
  long r;
  int err = 0;
  for (;;) {
    uint32_t seen = atomic_load(&s->word);
    if (vtime() >= deadline) {
      r = -1;
      err = ETIMEDOUT;
      break;
    }
    struct futex_waitv_ w[2] = {
        {val, (uintptr_t)uaddr, 2 | (private ? FUTEX_PRIVATE_FLAG : 0), 0},
        {seen, (uintptr_t)&s->word, 2 | FUTEX_PRIVATE_FLAG, 0},
    };
    r = REAL(syscall)(SYS_futex_waitv, w, 2, 0, NULL, 0);
    if (r == 0) break;
    if (r == 1) continue;
    err = errno;
    if (err == EAGAIN) {
      if (__atomic_load_n(uaddr, __ATOMIC_SEQ_CST) != val) break;
      continue;
    }
    break;
  }
  end_wait(s);
  if (r < 0) errno = err;
  return r;
}

// Requeued waiters wait on the second word from now on.
static void requeue_waiters(uintptr_t from, uintptr_t to) {
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    struct waiter *w = &waiters[i];
    if (atomic_load(&w->on) != ON_FUTEX || atomic_load(&w->object) != from) continue;
    atomic_store(&w->object, to);
    mark_woken(w);
  }
}

long syscall(long nr, ...) {
  va_list ap;
  va_start(ap, nr);
  long a1 = va_arg(ap, long), a2 = va_arg(ap, long), a3 = va_arg(ap, long);
  long a4 = va_arg(ap, long), a5 = va_arg(ap, long), a6 = va_arg(ap, long);
  va_end(ap);
  if (mode != MODE_MAX || nr != SYS_futex) return REAL(syscall)(nr, a1, a2, a3, a4, a5, a6);
  int op = (int)a2, cmd = op & FUTEX_CMD_MASK;
  const struct timespec *t = (const struct timespec *)a4;
  if (cmd == FUTEX_WAIT || cmd == FUTEX_WAIT_BITSET) {
    struct slot *s = get_slot();
    if (t && s && (cmd == FUTEX_WAIT || (uint32_t)a6 == FUTEX_BITSET_MATCH_ANY)) {
      int64_t now = vtime();
      int64_t deadline = cmd == FUTEX_WAIT ? now + ns(t)
                                           : to_vmono((op & FUTEX_CLOCK_REALTIME) ? CLOCK_REALTIME : CLOCK_MONOTONIC, ns(t));
      if (deadline - now <= huge_timeout) return virtual_futex((uint32_t *)a1, op, (uint32_t)a3, deadline);
    }
    if (!s) return REAL(syscall)(nr, a1, a2, a3, a4, a5, a6);
    enter_wait(s, ON_FUTEX, a1, NULL, 0);
    long r = REAL(syscall)(nr, a1, a2, a3, a4, a5, a6);
    int saved = errno;
    leave_wait(s);
    errno = saved;
    return r;
  }
  long r = REAL(syscall)(nr, a1, a2, a3, a4, a5, a6);
  int saved = errno;
  switch (cmd) {
    case FUTEX_WAKE:
    case FUTEX_WAKE_BITSET:
      wake_waiters(ON_FUTEX, a1);
      break;
    case FUTEX_WAKE_OP:
      wake_waiters(ON_FUTEX, a1);
      wake_waiters(ON_FUTEX, a5);
      break;
    case FUTEX_REQUEUE:
    case FUTEX_CMP_REQUEUE:
      requeue_waiters(a1, a5);
      break;
  }
  errno = saved;
  return r;
}

// ---------------------------------------------------------------------------------------------
// Condition variables (glibc layout; the bionic shim forwards to glibc)

static int cond_clock_word = -1;  // index of the 32-bit word holding the clock bit
static uint32_t cond_clock_bit;

static void find_cond_clock_bit(void) {
  pthread_condattr_t a;
  pthread_cond_t c1, c2;
  pthread_condattr_init(&a);
  pthread_cond_init(&c1, &a);
  pthread_condattr_setclock(&a, CLOCK_MONOTONIC);
  pthread_cond_init(&c2, &a);
  uint32_t *w1 = (uint32_t *)&c1, *w2 = (uint32_t *)&c2;
  for (int i = 0; i < (int)(sizeof c1 / 4); i++) {
    if (w1[i] != w2[i]) {
      cond_clock_word = i;
      cond_clock_bit = w1[i] ^ w2[i];
      break;
    }
  }
}

static clockid_t cond_clock(pthread_cond_t *c) {
  if (cond_clock_word < 0) return CLOCK_REALTIME;
  return (((uint32_t *)c)[cond_clock_word] & cond_clock_bit) ? CLOCK_MONOTONIC : CLOCK_REALTIME;
}

static int virtual_cond_wait(struct slot *s, pthread_cond_t *c, pthread_mutex_t *m, int64_t deadline) {
  if (vtime() >= deadline) return ETIMEDOUT;
  pthread_mutex_lock(&cond_lock);
  s->cond = c;
  s->mutex = m;
  pthread_mutex_unlock(&cond_lock);
  begin_wait(s, deadline, WAIT_COND, ON_COND, (uintptr_t)c, NULL, 0);
  int r = REAL(cond_wait)(c, m);
  pthread_mutex_lock(&cond_lock);
  s->cond = NULL;
  s->mutex = NULL;
  pthread_mutex_unlock(&cond_lock);
  end_wait(s);
  if (r == 0 && vtime() >= deadline) r = ETIMEDOUT;
  return r;
}

int pthread_cond_clockwait(pthread_cond_t *c, pthread_mutex_t *m, clockid_t clk, const struct timespec *t) {
  struct slot *s = mode == MODE_MAX ? get_slot() : NULL;
  if (!s) return REAL(cond_clockwait)(c, m, clk, t);
  if (is_virtual(clk) && to_vmono(clk, ns(t)) - vtime() <= huge_timeout) return virtual_cond_wait(s, c, m, to_vmono(clk, ns(t)));
  enter_wait(s, ON_COND, (uintptr_t)c, NULL, 0);
  int r = REAL(cond_clockwait)(c, m, clk, t);
  leave_wait(s);
  return r;
}

int pthread_cond_timedwait(pthread_cond_t *c, pthread_mutex_t *m, const struct timespec *t) {
  if (mode == MODE_MAX) return pthread_cond_clockwait(c, m, cond_clock(c), t);
  return REAL(cond_timedwait)(c, m, t);
}

int pthread_cond_wait(pthread_cond_t *c, pthread_mutex_t *m) {
  struct slot *s = mode == MODE_MAX ? get_slot() : NULL;
  if (!s) return REAL(cond_wait)(c, m);
  enter_wait(s, ON_COND, (uintptr_t)c, NULL, 0);
  int r = REAL(cond_wait)(c, m);
  leave_wait(s);
  return r;
}

int pthread_cond_signal(pthread_cond_t *c) {
  if (mode != MODE_MAX) return REAL(cond_signal)(c);
  struct slot *s = me ? me : get_slot();
  if (s) bump(&s->signals);
  int r = REAL(cond_signal)(c);
  wake_waiters(ON_COND, (uintptr_t)c);
  return r;
}

int pthread_cond_broadcast(pthread_cond_t *c) {
  if (mode != MODE_MAX) return REAL(cond_broadcast)(c);
  struct slot *s = me ? me : get_slot();
  if (s) bump(&s->signals);
  int r = REAL(cond_broadcast)(c);
  wake_waiters(ON_COND, (uintptr_t)c);
  return r;
}

int pthread_cond_destroy(pthread_cond_t *c) {
  if (mode == MODE_MAX) {
    pthread_mutex_lock(&cond_lock);
    int n = atomic_load(&slot_count);
    for (int i = 0; i < n; i++) {
      if (slots[i].cond == c) slots[i].cond = NULL;
    }
    pthread_mutex_unlock(&cond_lock);
  }
  return REAL(cond_destroy)(c);
}

int sem_timedwait(sem_t *s, const struct timespec *t) {
  log_unhandled(2, "sem_timedwait");
  return REAL(sem_timedwait)(s, t);
}
int sem_clockwait(sem_t *s, clockid_t c, const struct timespec *t) {
  log_unhandled(3, "sem_clockwait");
  return REAL(sem_clockwait)(s, c, t);
}
int pthread_mutex_timedlock(pthread_mutex_t *m, const struct timespec *t) {
  log_unhandled(4, "pthread_mutex_timedlock");
  return REAL(mutex_timedlock)(m, t);
}
int pthread_mutex_clocklock(pthread_mutex_t *m, clockid_t c, const struct timespec *t) {
  log_unhandled(5, "pthread_mutex_clocklock");
  return REAL(mutex_clocklock)(m, c, t);
}

// ---------------------------------------------------------------------------------------------
// Controller (max mode)

static struct {
  int64_t idle_ratio;     // an idle jump of D needs D/idle_ratio of real quiescence (external I/O)
  int64_t grace_cap;      // ... capped at this (real ns)
  int64_t short_jump;     // jumps up to this need no extra grace (frames)
  uint64_t poll_min;      // clock reads without a wait before a thread counts as polling
  uint64_t signal_min;    // condition signals without a wait before a thread counts as polling
  int64_t poll_step;      // virtual time one round of polling credit grants
  int64_t poll_gap;       // real time over which a poller must keep reading
  int64_t escape_after;   // real time without an advance before the escape step
  int64_t escape_step;    // virtual time the escape step grants
  int64_t watchdog;       // real time without an advance before blockers are logged
  int verify;             // also read the kernel state of every waiting thread before each advance
  int trace;              // write every advance to vclock-<pid>.trace
} cfg;

// Lateness of deliveries, upper bounds in us; the last bucket is open.
static const int64_t late_bounds_us[] = {25, 50, 100, 250, 500, 1000, 2000, 5000};
#define LATE_BUCKETS (sizeof late_bounds_us / sizeof *late_bounds_us + 1)

static struct {
  uint64_t idle_advances, poll_advances, escapes, checks, quiescent_checks, past_due_advances, watchdogs;
  uint64_t state_reads, sched_reads, gaps, verify_misses, uncovered_threads, external_threads;
  uint64_t sleeps, timeouts, settles, timeout_advances;
  int64_t idle_ns, poll_ns, escape_ns, gap_ns;
  uint64_t late_waits[LATE_BUCKETS], late_timers[LATE_BUCKETS];  // skip mode: deadlines reached in real time
  int64_t late_max;
  uint64_t late_logged;
} stats;

struct task {
  int tid;
  int stat_fd, sched_fd;
  int blocked;
  char wchan[64];  // for logs
  uint64_t pcount, run_ns;
  int sampled;        // pcount and run_ns come from a sample in which the task was blocked
  struct slot *slot;
  uint32_t confirmed;  // waiter seq of a wait the task was seen blocked in
  int poller, was_poller, parked;
  uint64_t reads, signals, reads0, signals0;
  int uncovered;       // seen blocked outside the library
  uint64_t uncovered_samples;
  int external_logged;
  int seen;  // generation
};

#define MAX_TASKS 1024
static struct task tasks[MAX_TASKS];
static int ntasks;
static int task_dir_fd = -1;
static int generation;

static struct task *find_task(int tid) {
  for (int i = 0; i < ntasks; i++) {
    if (tasks[i].tid == tid) return &tasks[i];
  }
  return NULL;
}

static int read_small(int fd, char *buf, int size) {
  int n = pread(fd, buf, size - 1, 0);
  if (n < 0) return -1;
  buf[n] = 0;
  return n;
}

// Blocked means sleeping interruptibly: waiting for another thread or for input. Running, runnable,
// waking and uninterruptible sleep (disk I/O such as fsync) count as running. Returns -1 if the task is gone.
static int read_state(struct task *t) {
  char buf[512];
  stats.state_reads++;
  if (read_small(t->stat_fd, buf, sizeof buf) <= 0) return -1;
  const char *end = strrchr(buf, ')');
  if (!end || !end[1]) return -1;
  t->blocked = end[2] == 'S' || end[2] == 'T' || end[2] == 't';
  return 0;
}

static const char *read_wchan(struct task *t) {
  char path[64];
  snprintf(path, sizeof path, "/proc/self/task/%d/wchan", t->tid);
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  t->wchan[0] = 0;
  if (fd >= 0) {
    read_small(fd, t->wchan, sizeof t->wchan);
    REAL(close)(fd);
  }
  return t->wchan;
}

// Reads whether one task is blocked, and its schedstat. Returns -1 if the task is gone.
static int sample_task(struct task *t) {
  char buf[128];
  if (read_state(t) != 0) return -1;
  stats.sched_reads++;
  if (read_small(t->sched_fd, buf, sizeof buf) <= 0) return -1;
  unsigned long long run, wait, count;
  if (sscanf(buf, "%llu %llu %llu", &run, &wait, &count) != 3) return -1;
  t->run_ns = run;
  t->pcount = count;
  return 0;
}

static struct slot *slot_of(struct task *t) {
  if (t->slot && atomic_load(&t->slot->tid) == t->tid) return t->slot;
  t->confirmed = 0;
  int tid = t->tid;
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    if (atomic_load(&slots[i].tid) == tid) return &slots[i];
  }
  return NULL;
}

// Lists the process's threads (minus the controller).
static void list_tasks(void) {
  char buf[8192];
  generation++;
  lseek(task_dir_fd, 0, SEEK_SET);
  for (;;) {
    long n = REAL(syscall)(SYS_getdents64, task_dir_fd, buf, sizeof buf);
    if (n <= 0) break;
    for (long off = 0; off < n;) {
      struct dirent64 *d = (struct dirent64 *)(buf + off);
      off += d->d_reclen;
      if (d->d_name[0] < '0' || d->d_name[0] > '9') continue;
      int tid = atoi(d->d_name);
      if (tid == controller_tid) continue;
      struct task *t = find_task(tid);
      if (!t) {
        if (ntasks == MAX_TASKS) continue;
        char path[64];
        t = &tasks[ntasks];
        *t = (struct task){.tid = tid};
        snprintf(path, sizeof path, "/proc/self/task/%d/stat", tid);
        t->stat_fd = open(path, O_RDONLY | O_CLOEXEC);
        snprintf(path, sizeof path, "/proc/self/task/%d/schedstat", tid);
        t->sched_fd = open(path, O_RDONLY | O_CLOEXEC);
        if (t->stat_fd < 0 || t->sched_fd < 0) {
          if (t->stat_fd >= 0) REAL(close)(t->stat_fd);
          if (t->sched_fd >= 0) REAL(close)(t->sched_fd);
          continue;
        }
        ntasks++;
      }
      t->seen = generation;
    }
  }
  for (int i = 0; i < ntasks;) {
    if (tasks[i].seen != generation) {
      REAL(close)(tasks[i].stat_fd);
      REAL(close)(tasks[i].sched_fd);
      tasks[i] = tasks[--ntasks];
    } else {
      i++;
    }
  }
}

static int is_poller(struct slot *s) {
  if (skip) return 0;
  return atomic_load(&s->reads) - atomic_load(&s->reads_at_wait) >= cfg.poll_min ||
         atomic_load(&s->signals) - atomic_load(&s->signals_at_wait) >= cfg.signal_min;
}

static char task_name_buf[64];
static const char *task_name(int tid) {
  char path[64];
  snprintf(path, sizeof path, "/proc/self/task/%d/comm", tid);
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  task_name_buf[0] = 0;
  if (fd >= 0) {
    int n = REAL(read)(fd, task_name_buf, sizeof task_name_buf - 1);
    if (n > 0) task_name_buf[n - 1] = 0;
    REAL(close)(fd);
  }
  return task_name_buf;
}

static const char *on_names[] = {"sleep", "futex", "cond", "epoll", "poll", "signal"};

// "<syscall nr> <args> in <function> (<library>)" of a blocked thread, from /proc/self/task/<tid>/syscall.
static char site_buf[512];
static const char *syscall_site(int tid) {
  char path[64], buf[256];
  snprintf(path, sizeof path, "/proc/self/task/%d/syscall", tid);
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  site_buf[0] = 0;
  if (fd < 0) return site_buf;
  int n = REAL(read)(fd, buf, sizeof buf - 1);
  REAL(close)(fd);
  if (n <= 0) return site_buf;
  buf[n] = 0;
  buf[strcspn(buf, "\n")] = 0;
  char *pc = strrchr(buf, ' ');
  if (!pc) return site_buf;
  *pc = 0;
  char *sp = strrchr(buf, ' ');
  int k = snprintf(site_buf, sizeof site_buf, "[%s]", buf);
  // Return addresses near the stack pointer, a rough backtrace.
  uintptr_t stack[256];
  struct iovec local = {stack, sizeof stack}, remote = {sp ? (void *)strtoul(sp + 1, NULL, 16) : NULL, sizeof stack};
  ssize_t got = sp ? process_vm_readv(getpid(), &local, 1, &remote, 1, 0) : -1;
  for (int i = 0, found = 0; i < got / (ssize_t)sizeof *stack && found < 6 && k < (int)sizeof site_buf - 80; i++) {
    Dl_info info;
    uintptr_t a = stack[i];
    if (a < 4096 || !dladdr((void *)a, &info) || !info.dli_sname || a - (uintptr_t)info.dli_saddr > 65536) continue;
    const char *lib = info.dli_fname ? strrchr(info.dli_fname, '/') : NULL;
    k += snprintf(site_buf + k, sizeof site_buf - k, " < %s+%#lx (%s)", info.dli_sname, (unsigned long)(a - (uintptr_t)info.dli_saddr),
                  lib ? lib + 1 : "?");
    found++;
  }
  return site_buf;
}

enum { BUSY, IDLE, POLLING, RECHECK };
enum { BLOCKER_RUNNING = 1, BLOCKER_SETTLING = 2 };  // why the last scan found a thread busy
static int last_blocker, last_blocker_kind;
static int check_external;  // the kernel state of waits that outside input can end is read only before long jumps

// Whether one thread can run. A thread waiting through the library is idle once the kernel showed it
// blocked in that wait (until it is marked woken), so its /proc files are read once per wait; a wait
// that outside input can end is read only before long jumps. Other threads are idle only when the
// kernel shows them blocked and they did not run since an earlier sample (RECHECK asks for that
// second sample).
static int classify(struct task *t) {
  struct slot *s = t->slot = slot_of(t);
  t->poller = 0;
  t->parked = 0;
  if (s) {
    struct waiter *w = waiter_of(s);
    int state = atomic_load(&w->state);
    uint32_t seq = atomic_load(&w->seq);
    int external = atomic_load(&w->external);
    if (state == WAITING && (external ? !check_external : t->confirmed == seq)) return IDLE;
    if (state != RUNNING) {
      t->sampled = 0;
      if (read_state(t) != 0) return BUSY;
      if (!t->blocked) {
        last_blocker_kind = state == WAITING ? BLOCKER_SETTLING : BLOCKER_RUNNING;
        return BUSY;
      }
      if (state == WAITING && !external && atomic_load(&w->state) == WAITING && atomic_load(&w->seq) == seq) t->confirmed = seq;
      if (external && !t->external_logged) {
        t->external_logged = 1;
        stats.external_threads++;
        logf_("external wait: %d %s on %s %ld", t->tid, task_name(t->tid), on_names[atomic_load(&w->on)],
              (long)atomic_load(&w->object));
      }
      return IDLE;
    }
    if (is_poller(s)) {
      t->poller = 1;
      t->reads = atomic_load(&s->reads);
      t->signals = atomic_load(&s->signals);
      return POLLING;
    }
  }
  uint64_t pcount = t->pcount, run_ns = t->run_ns;
  int had = t->sampled;
  t->sampled = 0;
  last_blocker_kind = BLOCKER_RUNNING;
  if (sample_task(t) != 0 || !t->blocked) return BUSY;
  t->sampled = 1;
  t->parked = s != NULL;
  t->uncovered_samples++;
  if (!t->uncovered) {
    t->uncovered = 1;
    stats.uncovered_threads++;
    logf_("uncovered: %d %s blocked in %s%s %s", t->tid, task_name(t->tid), read_wchan(t), s ? "" : " (no slot)",
          syscall_site(t->tid));
  }
  return had && t->pcount == pcount && t->run_ns == run_ns ? IDLE : RECHECK;
}

// One look at every thread. Returns 1 when each is idle or polling.
static int scan(int *pollers_out) {
  list_tasks();
  int parked_now = 0;
  for (int i = 0; i < ntasks; i++) {
    struct slot *s = tasks[i].slot;
    if (s && atomic_load(&s->tid) == tasks[i].tid && atomic_load(&waiter_of(s)->state) == RUNNING &&
        (tasks[i].parked || tasks[i].poller)) {
      parked_now++;
    }
  }
  atomic_store(&parked, parked_now);
  if (last_blocker) {
    struct task *t = find_task(last_blocker);
    if (t && classify(t) == BUSY) return 0;
  }
  int pollers = 0, recheck = 0;
  for (int i = 0; i < ntasks; i++) {
    struct task *t = &tasks[i];
    switch (classify(t)) {
      case BUSY:
        last_blocker = t->tid;
        return 0;
      case POLLING:
        pollers++;
        break;
      case RECHECK:
        recheck = 1;
        break;
    }
  }
  // A thread outside the library that ran since its last sample may have woken another one sampled
  // before it, so every thread outside the library is sampled again.
  for (int i = 0; i < ntasks && recheck; i++) {
    struct task *t = &tasks[i];
    if (!t->sampled) continue;
    uint64_t pcount = t->pcount, run_ns = t->run_ns;
    if (sample_task(t) != 0 || !t->blocked || t->pcount != pcount || t->run_ns != run_ns) {
      t->sampled = 0;
      last_blocker = t->tid;
      last_blocker_kind = BLOCKER_RUNNING;
      return 0;
    }
  }
  last_blocker = 0;
  *pollers_out = pollers;
  return 1;
}

// Earliest deadline later than `after`.
static int64_t next_deadline(int64_t after) {
  int64_t d = NONE;
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    if (!atomic_load(&slots[i].tid)) continue;
    int64_t x = atomic_load(&slots[i].deadline);
    if (x > after && x < d) d = x;
  }
  pthread_mutex_lock(&timers_lock);
  int hwm = atomic_load(&timer_hwm);
  for (int fd = 0; fd < hwm; fd++) {
    if (timers[fd].armed && timers[fd].deadline > after && timers[fd].deadline < d) d = timers[fd].deadline;
  }
  pthread_mutex_unlock(&timers_lock);
  return d;
}

// Whether the waiter of slot s is still in wait seq and blocked in the kernel.
static int blocked_in(struct slot *s, uint32_t seq) {
  struct task *t = find_task(atomic_load(&s->tid));
  struct waiter *w = waiter_of(s);
  return t && atomic_load(&w->state) != RUNNING && atomic_load(&w->seq) == seq && read_state(t) == 0 && t->blocked &&
         atomic_load(&w->seq) == seq;
}

static int64_t swept_until;  // virtual time of the last wake_due
static int64_t skipped_to;   // skip mode: target of the last skip

static void note_lateness(uint64_t *buckets, int64_t deadline, int64_t now, const char *what, int id) {
  if (!skip || deadline <= skipped_to) return;
  int64_t late = now - deadline;
  size_t b = 0;
  while (b < LATE_BUCKETS - 1 && late >= late_bounds_us[b] * 1000) b++;
  buckets[b]++;
  if (late > stats.late_max) stats.late_max = late;
  if (late >= 2 * MS && ++stats.late_logged <= 20) logf_("late delivery: %s %d, %.3f ms after its deadline", what, id, late / 1e6);
}

// Ends every wait whose deadline has passed, once per wait.
static void wake_due(void) {
  int64_t now = swept_until = vtime();
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    struct slot *s = &slots[i];
    uint32_t seq = atomic_load(&waiters[i].seq);
    if (!atomic_load(&s->tid) || atomic_load(&s->deadline) > now || atomic_load(&s->delivered) == seq) continue;
    int done = 0;
    switch (atomic_load(&s->kind)) {
      case WAIT_WORD:
        atomic_fetch_add(&s->word, 1);
        raw_futex(&s->word, FUTEX_WAKE_PRIVATE, 1, NULL);
        done = 1;
        break;
      case WAIT_EVENTFD: {
        uint64_t one = 1;
        done = s->eventfd > 0 && REAL(write)(s->eventfd, &one, sizeof one) == sizeof one;
        break;
      }
      case WAIT_COND:
        // Owning the waiter's mutex proves it is inside pthread_cond_wait, and so does the kernel
        // showing it blocked there, so the broadcast cannot be lost.
        pthread_mutex_lock(&cond_lock);
        if (s->cond && pthread_mutex_trylock(s->mutex) == 0) {
          REAL(cond_broadcast)(s->cond);
          pthread_mutex_unlock(s->mutex);
          done = 1;
        } else if (s->cond && blocked_in(s, seq)) {
          REAL(cond_broadcast)(s->cond);
          done = 1;
        }
        pthread_mutex_unlock(&cond_lock);
        break;
    }
    if (!done) continue;
    note_lateness(stats.late_waits, atomic_load(&s->deadline), now, "thread", atomic_load(&s->tid));
    atomic_store(&s->delivered, seq);
    if (atomic_load(&waiters[i].seq) == seq) mark_woken(&waiters[i]);
  }
  pthread_mutex_lock(&timers_lock);
  int hwm = atomic_load(&timer_hwm);
  for (int fd = 0; fd < hwm; fd++) {
    if (!timers[fd].armed || timers[fd].deadline > now) continue;
    note_lateness(stats.late_timers, timers[fd].deadline, now, "timerfd", fd);
    max_fire(fd);
  }
  pthread_mutex_unlock(&timers_lock);
}

static void real_sleep_ns(int64_t n) {
  if (n <= 0) return;
  struct timespec t = ts(n);
  REAL(nanosleep)(&t, NULL);
}

// Before an advance: a thread trusted to wait without a /proc read that the kernel shows runnable was
// woken through a path that did not mark it.
static void verify_waiting(void) {
  for (int i = 0; i < ntasks; i++) {
    struct task *t = &tasks[i];
    if (!t->slot) continue;
    struct waiter *w = waiter_of(t->slot);
    uint32_t seq = atomic_load(&w->seq);
    if (atomic_load(&w->state) != WAITING || t->confirmed != seq || read_state(t) != 0 || t->blocked) continue;
    if (atomic_load(&w->state) != WAITING || atomic_load(&w->seq) != seq || ++stats.verify_misses > 50) continue;
    logf_("verify: %d %s waits on %s %#lx but is runnable", t->tid, task_name(t->tid), on_names[atomic_load(&w->on)],
          (unsigned long)atomic_load(&w->object));
  }
}

// Skip mode: sleeps until the earliest pending deadline arrives in real time, a kick, or the fallback
// timeout. Returns whether the sleep timed out.
static int sleep_until_deadline(uint32_t seen, int64_t fallback) {
  int64_t wake = vtime() + fallback;
  int64_t d = next_deadline(swept_until);
  if (d < wake) wake = d;
  atomic_store(&wake_at, wake);
  struct timespec at = ts(wake - atomic_load(&skipped));
  return atomic_load(&hint) == seen &&
         REAL(syscall)(SYS_futex, &hint, FUTEX_WAIT_BITSET_PRIVATE, seen, &at, NULL, FUTEX_BITSET_MATCH_ANY) == -1 &&
         errno == ETIMEDOUT;
}

// Returns the virtual time to advance to, or NONE. Every thread must be idle or polling (scan), and
// no waiter may change state between the start of the first scan and the end of the last one. A due
// wait whose thread stays blocked (a cond waiter whose mutex another sleeping thread holds) does not
// stop time: the target is the earliest deadline still ahead, as real time would reach it.
static int64_t quiescent_target(int *pollers_out, int *past_due_out) {
  stats.checks++;
  if (holding()) return NONE;
  uint64_t e = atomic_load(&epoch);
  int pollers = 0;
  if (!scan(&pollers)) return NONE;
  int64_t now = vtime();
  int64_t target = next_deadline(now);
  int past_due = next_deadline(INT64_MIN) <= now;
  if (pollers && target > now + cfg.poll_step) target = now + cfg.poll_step;
  if (target == NONE) return NONE;
  int64_t gap = 0;
  if (target - now > cfg.short_jump) {
    gap = (target - now) / cfg.idle_ratio;
    if (gap > cfg.grace_cap) gap = cfg.grace_cap;
  }
  if (pollers && gap < cfg.poll_gap) gap = cfg.poll_gap;
  if (gap) {
    for (int i = 0; i < ntasks; i++) {
      struct task *t = &tasks[i];
      t->was_poller = t->poller;
      t->reads0 = t->reads;
      t->signals0 = t->signals;
    }
    stats.gaps++;
    stats.gap_ns += gap;
    if (skip) {
      atomic_store(&controller_sleeping, 1);
      sleep_until_deadline(atomic_load(&hint), gap);
      atomic_store(&controller_sleeping, 0);
    } else {
      real_sleep_ns(gap);
    }
    check_external = target - now > cfg.short_jump;
    int idle = scan(&pollers);
    check_external = 0;
    if (!idle) return NONE;
    for (int i = 0; i < ntasks; i++) {
      struct task *t = &tasks[i];
      if (t->was_poller && t->poller && t->reads == t->reads0 && t->signals == t->signals0) {
        last_blocker = t->tid;
        last_blocker_kind = BLOCKER_RUNNING;
        return NONE;
      }
    }
  }
  // Skip mode: deadlines that arrived during the scans are delivered before skipping past them.
  if (skip) {
    wake_due();
    past_due = next_deadline(INT64_MIN) <= swept_until;
  }
  // A request whose sender entered its wait before e was read did not change the epoch.
  if (atomic_load(&epoch) != e || atomic_load(&holds)) return NONE;
  if (cfg.verify) verify_waiting();
  // Threads blocked outside the library waited: their clock reads no longer count as polling.
  for (int i = 0; i < ntasks; i++) {
    if (tasks[i].parked) reset_poll_credit(tasks[i].slot);
  }
  stats.quiescent_checks++;
  *pollers_out = pollers;
  *past_due_out = past_due;
  int64_t fresh = next_deadline(now);
  if (fresh < target) target = fresh;
  return target;
}

static void log_blockers(const char *why) {
  logf_("%s: next deadline %+.3f ms, threads:", why, (next_deadline(INT64_MIN) - vtime()) / 1e6);
  for (int i = 0; i < ntasks; i++) {
    struct task *t = &tasks[i];
    if (sample_task(t) != 0) continue;
    struct slot *s = slot_of(t);
    char line[320];
    int k = snprintf(line, sizeof line, "  %d %-16s %s pcount=%llu", t->tid, task_name(t->tid), read_wchan(t),
                     (unsigned long long)t->pcount);
    if (s) {
      struct waiter *w = waiter_of(s);
      int64_t d = atomic_load(&s->deadline);
      snprintf(line + k, sizeof line - k,
               " state=%d on=%s seq=%u kind=%d delivered=%u deadline=%s%.3f reads=%llu since_wait=%llu signals_since=%llu",
               atomic_load(&w->state), on_names[atomic_load(&w->on)], atomic_load(&w->seq), atomic_load(&s->kind),
               atomic_load(&s->delivered), d == NONE ? "none " : "", d == NONE ? 0.0 : (d - vtime()) / 1e6,
               (unsigned long long)atomic_load(&s->reads),
               (unsigned long long)(atomic_load(&s->reads) - atomic_load(&s->reads_at_wait)),
               (unsigned long long)(atomic_load(&s->signals) - atomic_load(&s->signals_at_wait)));
    }
    logf_("%s", line);
  }
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    int tid = atomic_load(&slots[i].tid);
    int64_t d = atomic_load(&slots[i].deadline);
    if (tid && d != NONE && !find_task(tid)) logf_("  slot of gone thread %d kind=%d deadline=%+.3f", tid,
                                                  atomic_load(&slots[i].kind), (d - vtime()) / 1e6);
  }
  pthread_mutex_lock(&timers_lock);
  int hwm = atomic_load(&timer_hwm);
  for (int fd = 0; fd < hwm; fd++) {
    if (timers[fd].armed) logf_("  timerfd %d deadline=%+.3f interval=%lld", fd, (timers[fd].deadline - vtime()) / 1e6,
                                (long long)timers[fd].interval);
  }
  pthread_mutex_unlock(&timers_lock);
}

static void log_past_due(int64_t now, int64_t target) {
  logf_("advancing %+.3f ms past waits that are due but still blocked:", (target - now) / 1e6);
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    int tid = atomic_load(&slots[i].tid);
    int64_t d = atomic_load(&slots[i].deadline);
    if (tid && d <= now) {
      logf_("  %d %s kind=%d state=%d delivered=%d due %.3f ms ago", tid, task_name(tid), atomic_load(&slots[i].kind),
            atomic_load(&waiters[i].state), atomic_load(&slots[i].delivered) == atomic_load(&waiters[i].seq), (now - d) / 1e6);
    }
  }
}

static int stats_fd = -1;
static int timeline_fd = -1;
static int trace_fd = -1;
static char trace_buf[65536];
static int trace_len;

static void flush_trace(void) {
  if (trace_fd >= 0 && trace_len) REAL(write)(trace_fd, trace_buf, trace_len);
  trace_len = 0;
}

static void trace_advance(int64_t target, char kind) {
  if (trace_fd < 0) return;
  if (trace_len > (int)sizeof trace_buf - 64) flush_trace();
  trace_len += snprintf(trace_buf + trace_len, sizeof trace_buf - trace_len, "%lld %c %lld\n", (long long)(target - start_v), kind,
                        (long long)(real_now(CLOCK_REALTIME) / MS));
}

static void write_stats(void) {
  flush_trace();
  if (timeline_fd >= 0) {
    char line[160];
    int k = snprintf(line, sizeof line, "%.3f %.6f %llu %llu %llu\n", real_now(CLOCK_REALTIME) / 1e9,
                     (vtime() - start_v) / 1e9, (unsigned long long)stats.idle_advances,
                     (unsigned long long)stats.poll_advances, (unsigned long long)stats.escapes);
    REAL(write)(timeline_fd, line, k);
  }
  if (stats_fd < 0) return;
  char buf[8192];
  int n = snprintf(buf, sizeof buf,
                   "pid %d\nvirtual_s %.6f\nreal_s %.6f\ncontroller_cpu_s %.3f\nidle_advances %llu %.3f\npoll_advances %llu %.3f\n"
                   "escapes %llu %.3f\nchecks %llu quiescent %llu past_due_advances %llu\nwatchdogs %llu\n"
                   "gaps %llu %.3f\nstate_reads %llu sched_reads %llu\nverify_misses %llu\n"
                   "external_threads %llu\nuncovered_threads %llu\nsleeps %llu timeouts %llu (then advanced %llu) settles %llu\n",
                   getpid(), (vtime() - start_v) / 1e9, (real_now(CLOCK_MONOTONIC) - start_real) / 1e9,
                   real_now(CLOCK_THREAD_CPUTIME_ID) / 1e9, (unsigned long long)stats.idle_advances, stats.idle_ns / 1e9,
                   (unsigned long long)stats.poll_advances, stats.poll_ns / 1e9,
                   (unsigned long long)stats.escapes, stats.escape_ns / 1e9,
                   (unsigned long long)stats.checks, (unsigned long long)stats.quiescent_checks,
                   (unsigned long long)stats.past_due_advances, (unsigned long long)stats.watchdogs,
                   (unsigned long long)stats.gaps, stats.gap_ns / 1e9, (unsigned long long)stats.state_reads,
                   (unsigned long long)stats.sched_reads, (unsigned long long)stats.verify_misses,
                   (unsigned long long)stats.external_threads, (unsigned long long)stats.uncovered_threads,
                   (unsigned long long)stats.sleeps, (unsigned long long)stats.timeouts,
                   (unsigned long long)stats.timeout_advances, (unsigned long long)stats.settles);
  for (int i = 0; i < ntasks && n < (int)sizeof buf - 128; i++) {
    struct task *t = &tasks[i];
    if (t->uncovered) {
      n += snprintf(buf + n, sizeof buf - n, "  uncovered %d %s %s samples=%llu\n", t->tid, task_name(t->tid), t->wchan,
                    (unsigned long long)t->uncovered_samples);
    }
  }
  if (skip) {
    n += snprintf(buf + n, sizeof buf - n, "skipped_s %.6f\nlate_max_us %.1f\nlate_waits", atomic_load(&skipped) / 1e9,
                  stats.late_max / 1e3);
    for (size_t b = 0; b < LATE_BUCKETS; b++) n += snprintf(buf + n, sizeof buf - n, " %llu", (unsigned long long)stats.late_waits[b]);
    n += snprintf(buf + n, sizeof buf - n, "\nlate_timers");
    for (size_t b = 0; b < LATE_BUCKETS; b++) n += snprintf(buf + n, sizeof buf - n, " %llu", (unsigned long long)stats.late_timers[b]);
    n += snprintf(buf + n, sizeof buf - n, "\nholds reply %llu budget %llu close %llu held_s %.3f\n",
                  (unsigned long long)atomic_load(&hold_ends[HOLD_REPLY]), (unsigned long long)atomic_load(&hold_ends[HOLD_BUDGET]),
                  (unsigned long long)atomic_load(&hold_ends[HOLD_CLOSE]), atomic_load(&hold_ns) / 1e9);
  }
  n += snprintf(buf + n, sizeof buf - n, "vnow_ns %lld\n", (long long)vtime());
  pwrite(stats_fd, buf, n, 0);
  ftruncate(stats_fd, n);
}

// A thread that entered a wait but is not blocked yet gives no further signal when it blocks, so the
// controller polls it briefly instead of sleeping.
static void wait_for_settling(void) {
  struct task *t = find_task(last_blocker);
  for (int i = 0; t && i < 200; i++) {
    sched_yield();
    struct slot *s = slot_of(t);
    if (!s || atomic_load(&waiter_of(s)->state) == RUNNING || read_state(t) != 0 || t->blocked) return;
  }
}

static void *controller(void *unused) {
  (void)unused;
  controller_tid = gettid();
  if (skip) prctl(PR_SET_TIMERSLACK, 1);
  sigset_t all;
  sigfillset(&all);
  pthread_sigmask(SIG_BLOCK, &all, NULL);
  task_dir_fd = open("/proc/self/task", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  int64_t last_advance = real_now(CLOCK_MONOTONIC), last_watchdog = 0, last_stats = 0;
  int timed_out = 0;
  for (;;) {
    uint32_t seen = atomic_load(&hint);
    atomic_store(&wake_at, NONE);
    wake_due();
    int pollers = 0, past_due = 0;
    last_blocker_kind = 0;
    int64_t target = quiescent_target(&pollers, &past_due);
    int64_t real = real_now(CLOCK_MONOTONIC);
    int64_t now = vtime();
    if (target != NONE && target > now) {
      if (past_due && ++stats.past_due_advances <= 20) log_past_due(now, target);
      if (skip) {
        atomic_fetch_add(&skipped, target - now);
        skipped_to = target;
      } else {
        atomic_store(&vnow, target);
      }
      if (pollers) {
        stats.poll_advances++;
        stats.poll_ns += target - now;
      } else {
        stats.idle_advances++;
        stats.idle_ns += target - now;
      }
      trace_advance(target, pollers ? 'p' : 'i');
      stats.timeout_advances += timed_out;
      timed_out = 0;
      wake_due();
      last_advance = real;
      continue;
    }
    if (!skip && real - last_advance > cfg.escape_after) {
      int64_t d = next_deadline(now);
      if (d != NONE) {
        int64_t step = d - now < cfg.escape_step ? d - now : cfg.escape_step;
        atomic_store(&vnow, now + step);
        stats.escapes++;
        stats.escape_ns += step;
        trace_advance(now + step, 'e');
        if (stats.escapes <= 20 || stats.escapes % 1000 == 0) {
          logf_("escape #%llu: +%.3f ms after %.1f ms real without quiescence, blocker %d %s",
                (unsigned long long)stats.escapes, step / 1e6, (real - last_advance) / 1e6, last_blocker,
                task_name(last_blocker));
        }
        wake_due();
        last_advance = real;
        continue;
      }
    }
    if (atomic_load(&holds)) last_advance = real;  // held skips are not a stall
    if (real - last_advance > cfg.watchdog && real - last_watchdog > cfg.watchdog) {
      stats.watchdogs++;
      log_blockers("virtual time stopped advancing");
      last_watchdog = real;
    }
    if (real - last_stats > 250 * MS) {
      write_stats();
      last_stats = real;
    }
    if (last_blocker_kind == BLOCKER_SETTLING) {
      stats.settles++;
      wait_for_settling();
      continue;
    }
    int64_t fallback = next_deadline(INT64_MIN) == NONE ? 5 * MS : 2 * MS;
    atomic_store(&controller_sleeping, 1);
    stats.sleeps++;
    if (skip) {
      timed_out = sleep_until_deadline(seen, fallback);
    } else {
      struct timespec t = ts(fallback);
      timed_out = atomic_load(&hint) == seen && raw_futex(&hint, FUTEX_WAIT_PRIVATE, seen, &t) == -1 && errno == ETIMEDOUT;
    }
    stats.timeouts += timed_out;
    atomic_store(&controller_sleeping, 0);
  }
  return NULL;
}

static int64_t env_int(const char *name, int64_t def) {
  const char *v = getenv(name);
  return v && *v ? strtoll(v, NULL, 10) : def;
}

static void child_after_fork(void) { mode = MODE_OFF; }

static void start_max_mode(int skip_idle) {
  skip = skip_idle;
  cfg.idle_ratio = env_int("VCLOCK_IDLE_RATIO", 100);
  cfg.grace_cap = env_int("VCLOCK_GRACE_CAP_US", 20000) * 1000;
  cfg.short_jump = env_int("VCLOCK_SHORT_JUMP_US", 20000) * 1000;
  cfg.poll_min = env_int("VCLOCK_POLL_MIN", 16384);
  cfg.signal_min = env_int("VCLOCK_SIGNAL_MIN", 262144);
  cfg.poll_step = env_int("VCLOCK_POLL_STEP_US", 1000) * 1000;
  cfg.poll_gap = env_int("VCLOCK_POLL_GAP_US", 50) * 1000;
  cfg.escape_after = env_int("VCLOCK_ESCAPE_MS", 100) * MS;
  cfg.escape_step = env_int("VCLOCK_ESCAPE_STEP_US", 1000) * 1000;
  cfg.watchdog = env_int("VCLOCK_WATCHDOG_MS", 5000) * MS;
  cfg.verify = env_int("VCLOCK_VERIFY", 0);
  cfg.trace = env_int("VCLOCK_TRACE", 0);
  huge_timeout = env_int("VCLOCK_HUGE_TIMEOUT_S", 86400) * SEC;
  hold_budget = env_int("VCLOCK_HOLD_BUDGET_MS", 20000) * MS;
  read_step = env_int("VCLOCK_READ_STEP_NS", 1);
  read_lead_cap = env_int("VCLOCK_READ_LEAD_CAP_US", 1000) * 1000;
  const char *dir = getenv("VCLOCK_LOG_DIR");
  if (dir) {
    char path[512];
    snprintf(path, sizeof path, "%s/vclock-%d.log", dir, getpid());
    log_fd = open(path, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0644);
    snprintf(path, sizeof path, "%s/vclock-%d.stats", dir, getpid());
    stats_fd = open(path, O_RDWR | O_CREAT | O_CLOEXEC, 0644);
    snprintf(path, sizeof path, "%s/vclock-%d.timeline", dir, getpid());
    timeline_fd = open(path, O_WRONLY | O_CREAT | O_APPEND | O_CLOEXEC, 0644);
    if (cfg.trace) {
      snprintf(path, sizeof path, "%s/vclock-%d.trace", dir, getpid());
      trace_fd = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
    }
  }
  find_cond_clock_bit();
  pthread_key_create(&slot_key, free_slot);
  pthread_atfork(NULL, NULL, child_after_fork);
  int64_t mono = real_now(CLOCK_MONOTONIC);
  off_boot = real_now(CLOCK_BOOTTIME) - mono;
  off_real = real_now(CLOCK_REALTIME) - mono;
  off_tai = real_now(CLOCK_TAI) - mono;
  atomic_store(&vnow, mono);
  start_real = mono;
  start_v = mono;
  mode = MODE_MAX;
  logf_("%s mode: idle_ratio=%lld grace_cap=%lldus poll_min=%llu poll_step=%lldus escape=%lldms hold_budget=%lldms cond clock word %d bit %x",
        skip ? "skip" : "max", (long long)cfg.idle_ratio, (long long)cfg.grace_cap / 1000, (unsigned long long)cfg.poll_min,
        (long long)cfg.poll_step / 1000, (long long)cfg.escape_after / MS, (long long)hold_budget / MS, cond_clock_word, cond_clock_bit);
  pthread_t t;
  pthread_attr_t a;
  pthread_attr_init(&a);
  pthread_attr_setdetachstate(&a, PTHREAD_CREATE_DETACHED);
  pthread_create(&t, &a, controller, NULL);
  pthread_setname_np(t, "vclock-ctl");
}

// Page mode: re-arms every pending virtual timer after the controller changes the clock.
static void *rearm_loop(void *unused) {
  (void)unused;
  uint32_t seen = atomic_load(&ctl->wake);
  for (;;) {
    struct timespec t = ts(SEC);
    raw_futex(&ctl->wake, FUTEX_WAIT, seen, &t);
    uint32_t now = atomic_load(&ctl->wake);
    if (now == seen) continue;
    seen = now;
    pthread_mutex_lock(&timers_lock);
    int hwm = atomic_load(&timer_hwm);
    for (int fd = 0; fd < hwm; fd++) {
      if (timers[fd].armed) page_arm(fd, timers[fd].deadline);
    }
    pthread_mutex_unlock(&timers_lock);
  }
  return NULL;
}

static void start_page_mode(const char *path) {
  int fd = open(path, O_RDWR);
  if (fd < 0) return;
  ctl = mmap(NULL, 4096, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  close(fd);
  if (ctl == MAP_FAILED) {
    ctl = NULL;
    return;
  }
  off_boot = real_now(CLOCK_BOOTTIME) - real_now(CLOCK_MONOTONIC);
  mode = MODE_PAGE;
  pthread_t t;
  pthread_create(&t, NULL, rearm_loop, NULL);
  pthread_setname_np(t, "vclock-rearm");
}

// ---------------------------------------------------------------------------------------------
// droidsim's bionic shim (host/lib64/droidsim/bionic/libc.so) binds the app's libc calls with
// dlsym(handle of libc_compat.so or libc.so.6, name), which skips LD_PRELOAD. Its dlsym calls go
// through the global scope, so answering them here routes Hermes, libc++ and the app's own native
// code to the virtual clock too.

static int vclock_poll_chk(struct pollfd *fds, nfds_t n, int timeout, size_t fdslen) {
  (void)fdslen;
  return poll(fds, n, timeout);
}

static const struct { const char *name; void *fn; } shim_overrides[] = {
    {"clock_gettime", clock_gettime}, {"gettimeofday", gettimeofday}, {"time", time},
    {"clock_nanosleep", clock_nanosleep}, {"nanosleep", nanosleep}, {"usleep", usleep}, {"sleep", sleep},
    {"timerfd_create", timerfd_create}, {"timerfd_settime", timerfd_settime}, {"timerfd_gettime", timerfd_gettime},
    {"epoll_wait", epoll_wait}, {"epoll_pwait", epoll_pwait}, {"epoll_pwait2", epoll_pwait2},
    {"poll", poll}, {"ppoll", ppoll}, {"__poll_chk", vclock_poll_chk}, {"select", select}, {"pselect", pselect},
    {"syscall", syscall}, {"pthread_cond_wait", pthread_cond_wait}, {"pthread_cond_timedwait", pthread_cond_timedwait},
    {"pthread_cond_clockwait", pthread_cond_clockwait}, {"pthread_cond_signal", pthread_cond_signal},
    {"pthread_cond_broadcast", pthread_cond_broadcast}, {"pthread_cond_destroy", pthread_cond_destroy},
    {"pthread_mutex_timedlock", pthread_mutex_timedlock}, {"pthread_mutex_clocklock", pthread_mutex_clocklock},
    {"eventfd", eventfd}, {"eventfd_write", eventfd_write}, {"pipe", pipe}, {"pipe2", pipe2}, {"socketpair", socketpair},
    {"socket", socket}, {"accept", accept}, {"accept4", accept4}, {"epoll_create", epoll_create},
    {"epoll_create1", epoll_create1}, {"epoll_ctl", epoll_ctl}, {"dup", dup}, {"dup2", dup2}, {"dup3", dup3},
    {"fcntl", fcntl}, {"close", close}, {"shutdown", shutdown}, {"write", write}, {"writev", writev}, {"send", send},
    {"sendto", sendto}, {"sendmsg", sendmsg}, {"read", read}, {"recv", recv}, {"recvfrom", recvfrom},
    {"recvmsg", recvmsg}, {"sigtimedwait", sigtimedwait}, {"sigwaitinfo", sigwaitinfo}, {"sigwait", sigwait},
};

static _Atomic int shim_overridden;

static void *shim_override(const char *name, void *caller) {
  for (size_t i = 0; i < sizeof shim_overrides / sizeof *shim_overrides; i++) {
    if (strcmp(name, shim_overrides[i].name)) continue;
    Dl_info info;
    if (!dladdr(caller, &info) || !info.dli_fname) return NULL;
    size_t len = strlen(info.dli_fname);
    const char *suffix = "/droidsim/bionic/libc.so";
    if (len < strlen(suffix) || strcmp(info.dli_fname + len - strlen(suffix), suffix)) return NULL;
    if (atomic_fetch_add(&shim_overridden, 1) == 0) logf_("bionic shim binds through vclock (first: %s)", name);
    return shim_overrides[i].fn;
  }
  return NULL;
}

void *dlsym(void *handle, const char *name) {
  if (mode == MODE_MAX && handle != RTLD_NEXT && handle != RTLD_DEFAULT && name) {
    void *mine = shim_override(name, __builtin_return_address(0));
    if (mine) return mine;
  }
  resolve_reals();
  // A tail call keeps the caller's return address, which RTLD_NEXT lookups depend on.
  __attribute__((musttail)) return real_dlsym(handle, name);
}

static int is_final_engine(void) {
  char exe[512] = {0};
  if (readlink("/proc/self/exe", exe, sizeof exe - 1) <= 0) return 0;
  const char *base = strrchr(exe, '/');
  return base && !strcmp(base + 1, "apksim_engine") && getenv("DROIDSIM_LAUNCHER_REEXEC");
}

__attribute__((constructor)) static void init(void) {
  resolve_reals();
  const char *m = getenv("VCLOCK_MODE");
  if (m && (!strcmp(m, "max") || !strcmp(m, "skip"))) {
    if (is_final_engine() || getenv("VCLOCK_ANY_PROCESS")) start_max_mode(!strcmp(m, "skip"));
    return;
  }
  const char *path = getenv("VCLOCK_FILE");
  if (path) start_page_mode(path);
}
