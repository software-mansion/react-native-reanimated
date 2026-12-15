// LD_PRELOAD virtual clock for the apksim engine process.
//
// Page mode (VCLOCK_FILE): unchanged from frontend/vclock. A 4 KiB control file shared with
// vclockctl.py holds pause/step/resume state; CLOCK_MONOTONIC/BOOTTIME reads, clock_nanosleep and
// timerfd deadlines follow it.
//
// Max mode (VCLOCK_MODE=max, only in the re-executed apksim_engine): virtual time is frozen and only
// a controller thread inside the process moves it. Every timed wait of the app is turned into a
// virtual deadline plus an untimed kernel wait that the controller can end. The controller jumps to
// the earliest deadline when no thread can run (see quiescent_target).
#define _GNU_SOURCE
#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/futex.h>
#include <poll.h>
#include <pthread.h>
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
#include <sys/select.h>
#include <sys/syscall.h>
#include <sys/time.h>
#include <sys/timerfd.h>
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
static int64_t vtime(void) { return atomic_load(&vnow); }

// Clock reads return strictly increasing values: each read observes at least read_step past the
// previous one (any thread), so work queued in sequence gets distinct timestamps even while the
// cursor stands still (React Native's RuntimeScheduler orders equal expiration times arbitrarily).
// The lead over the cursor is capped so reads alone cannot stand in for polling credit.
static _Atomic int64_t observed;
static int64_t read_step = 1, read_lead_cap = MS;
static int64_t read_virtual(void) {
  int64_t v = vtime();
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

enum { WAIT_WORD = 1, WAIT_EVENTFD = 2, WAIT_COND = 3 };

struct slot {
  _Atomic int tid;                // 0 = free
  _Atomic uint32_t word;          // bumped by the controller to end a WAIT_WORD wait
  _Atomic int64_t deadline;       // virtual CLOCK_MONOTONIC, NONE outside timed waits
  _Atomic int kind;
  _Atomic int woken;              // controller already ended this wait
  pthread_cond_t *cond;           // WAIT_COND, guarded by cond_lock
  pthread_mutex_t *mutex;
  int eventfd, epoll;             // lazily created, kept with the slot (the controller may still write eventfd)
  int epoll_target;               // user epoll fd registered in epoll
  _Atomic uint64_t reads, reads_at_wait;    // clock reads
  _Atomic uint64_t signals, signals_at_wait;  // condition signals
};

#define MAX_SLOTS 4096
static struct slot slots[MAX_SLOTS];
static _Atomic int slot_count;  // high-water mark
static __thread struct slot *me __attribute__((tls_model("initial-exec")));
static pthread_key_t slot_key;
static pthread_mutex_t cond_lock = PTHREAD_MUTEX_INITIALIZER;

static _Atomic uint32_t hint;  // futex word the controller sleeps on
static int controller_tid;

static void free_slot(void *p) {
  struct slot *s = p;
  if (s->epoll > 0 && s->epoll_target >= 0) epoll_ctl(s->epoll, EPOLL_CTL_DEL, s->epoll_target, NULL);
  s->epoll_target = -1;
  atomic_store(&s->deadline, NONE);
  atomic_store(&s->tid, 0);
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

static void kick_controller(void) {
  atomic_fetch_add(&hint, 1);
  raw_futex(&hint, FUTEX_WAKE_PRIVATE, 1, NULL);
}

static void note_untimed_wait(void) {
  struct slot *s = get_slot();
  if (!s) return;
  atomic_store_explicit(&s->reads_at_wait, atomic_load_explicit(&s->reads, memory_order_relaxed), memory_order_relaxed);
  atomic_store_explicit(&s->signals_at_wait, atomic_load_explicit(&s->signals, memory_order_relaxed), memory_order_relaxed);
  kick_controller();
}

static void begin_wait(struct slot *s, int64_t deadline, int kind) {
  atomic_store(&s->woken, 0);
  atomic_store(&s->kind, kind);
  atomic_store_explicit(&s->reads_at_wait, atomic_load_explicit(&s->reads, memory_order_relaxed), memory_order_relaxed);
  atomic_store_explicit(&s->signals_at_wait, atomic_load_explicit(&s->signals, memory_order_relaxed), memory_order_relaxed);
  atomic_store(&s->deadline, deadline);
  kick_controller();
}

static void end_wait(struct slot *s) {
  atomic_store(&s->deadline, NONE);
  atomic_store(&s->kind, 0);
}

static int ensure_eventfd(struct slot *s) {
  if (s->eventfd <= 0) s->eventfd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
  return s->eventfd;
}

static void drain_eventfd(struct slot *s) {
  uint64_t v;
  while (read(s->eventfd, &v, sizeof v) == sizeof v) {}
}

// Timed waits longer than this are treated as untimed (Looper waits ~6.9 days between timerfd
// deadlines); jumping days ahead would only fire unrelated watchdogs.
static int64_t huge_timeout = 86400 * SEC;

// Blocks until virtual time reaches deadline. Returns 0, or EINTR when a signal interrupts the wait.
static int wait_word(int64_t deadline) {
  struct slot *s = get_slot();
  if (!s) return EAGAIN;
  begin_wait(s, deadline, WAIT_WORD);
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

#define MAX_FDS 65536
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
    if (deadline - now > huge_timeout) return REAL(clock_nanosleep)(c, flags, req, rem);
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
  }
  pthread_mutex_unlock(&timers_lock);
  if (mode == MODE_MAX) kick_controller();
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
    s->epoll = epoll_create1(EPOLL_CLOEXEC);
    struct epoll_event e = {.events = EPOLLIN, .data.u64 = 0};
    epoll_ctl(s->epoll, EPOLL_CTL_ADD, s->eventfd, &e);
  }
  if (s->epoll_target != epfd && s->epoll_target >= 0) epoll_ctl(s->epoll, EPOLL_CTL_DEL, s->epoll_target, NULL);
  s->epoll_target = epfd;
  struct epoll_event e = {.events = EPOLLIN, .data.u64 = 1};
  if (epoll_ctl(s->epoll, EPOLL_CTL_ADD, epfd, &e) != 0 && errno != EEXIST) return -2;
  drain_eventfd(s);
  begin_wait(s, deadline, WAIT_EVENTFD);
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

int epoll_pwait(int epfd, struct epoll_event *events, int max, int timeout, const sigset_t *mask) {
  if (mode == MODE_MAX && timeout != 0) {
    if (timeout > 0 && timeout * MS <= huge_timeout) {
      int r = virtual_epoll(epfd, events, max, vtime() + timeout * MS, mask);
      if (r != -2) return r;
    } else {
      note_untimed_wait();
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
      note_untimed_wait();
    }
  }
  return REAL(epoll_pwait2)(epfd, events, max, timeout, mask);
}

static int virtual_poll(struct pollfd *fds, nfds_t n, int64_t deadline, const sigset_t *mask) {
  struct slot *s = get_slot();
  if (!s || ensure_eventfd(s) < 0 || n > 1024) return -2;
  struct pollfd all[n + 1];
  memcpy(all, fds, n * sizeof *fds);
  all[n] = (struct pollfd){s->eventfd, POLLIN, 0};
  drain_eventfd(s);
  begin_wait(s, deadline, WAIT_EVENTFD);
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
  for (nfds_t i = 0; i < n; i++) fds[i].revents = all[i].revents;
  errno = saved;
  return r;
}

int ppoll(struct pollfd *fds, nfds_t n, const struct timespec *timeout, const sigset_t *mask) {
  if (mode == MODE_MAX && (!timeout || ns(timeout) != 0)) {
    if (timeout && ns(timeout) <= huge_timeout) {
      int r = virtual_poll(fds, n, vtime() + ns(timeout), mask);
      if (r != -2) return r;
    } else {
      note_untimed_wait();
    }
  }
  return REAL(ppoll)(fds, n, timeout, mask);
}

int poll(struct pollfd *fds, nfds_t n, int timeout) {
  if (timeout < 0) return ppoll(fds, n, NULL, NULL);
  struct timespec t = ts(timeout * MS);
  return ppoll(fds, n, &t, NULL);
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
  begin_wait(s, deadline, WAIT_WORD);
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

long syscall(long nr, ...) {
  va_list ap;
  va_start(ap, nr);
  long a1 = va_arg(ap, long), a2 = va_arg(ap, long), a3 = va_arg(ap, long);
  long a4 = va_arg(ap, long), a5 = va_arg(ap, long), a6 = va_arg(ap, long);
  va_end(ap);
  if (mode == MODE_MAX && nr == SYS_futex) {
    int op = (int)a2, cmd = op & FUTEX_CMD_MASK;
    const struct timespec *t = (const struct timespec *)a4;
    if (cmd == FUTEX_WAIT || (cmd == FUTEX_WAIT_BITSET && (uint32_t)a6 == FUTEX_BITSET_MATCH_ANY)) {
      if (!t) {
        note_untimed_wait();
      } else {
        int64_t now = vtime();
        int64_t deadline = cmd == FUTEX_WAIT ? now + ns(t)
                                             : to_vmono((op & FUTEX_CLOCK_REALTIME) ? CLOCK_REALTIME : CLOCK_MONOTONIC, ns(t));
        if (deadline - now <= huge_timeout) {
          long r = virtual_futex((uint32_t *)a1, op, (uint32_t)a3, deadline);
          if (r != -2) return r;
        }
      }
    }
  }
  return REAL(syscall)(nr, a1, a2, a3, a4, a5, a6);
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

static int virtual_cond_wait(pthread_cond_t *c, pthread_mutex_t *m, int64_t deadline) {
  struct slot *s = get_slot();
  if (!s) return -2;
  if (vtime() >= deadline) return ETIMEDOUT;
  pthread_mutex_lock(&cond_lock);
  s->cond = c;
  s->mutex = m;
  pthread_mutex_unlock(&cond_lock);
  begin_wait(s, deadline, WAIT_COND);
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
  if (mode == MODE_MAX && is_virtual(clk)) {
    int64_t deadline = to_vmono(clk, ns(t));
    if (deadline - vtime() <= huge_timeout) {
      int r = virtual_cond_wait(c, m, deadline);
      if (r != -2) return r;
    }
  }
  return REAL(cond_clockwait)(c, m, clk, t);
}

int pthread_cond_timedwait(pthread_cond_t *c, pthread_mutex_t *m, const struct timespec *t) {
  if (mode == MODE_MAX) return pthread_cond_clockwait(c, m, cond_clock(c), t);
  return REAL(cond_timedwait)(c, m, t);
}

int pthread_cond_wait(pthread_cond_t *c, pthread_mutex_t *m) {
  if (mode == MODE_MAX) note_untimed_wait();
  return REAL(cond_wait)(c, m);
}

int pthread_cond_signal(pthread_cond_t *c) {
  if (mode == MODE_MAX) {
    struct slot *s = me ? me : get_slot();
    if (s) bump(&s->signals);
  }
  return REAL(cond_signal)(c);
}

int pthread_cond_broadcast(pthread_cond_t *c) {
  if (mode == MODE_MAX) {
    struct slot *s = me ? me : get_slot();
    if (s) bump(&s->signals);
  }
  return REAL(cond_broadcast)(c);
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
} cfg;

static struct {
  uint64_t idle_advances, poll_advances, escapes, checks, quiescent_checks, past_due_advances;
  int64_t idle_ns, poll_ns, escape_ns;
} stats;

struct task {
  int tid;
  int wchan_fd, sched_fd;
  int blocked;
  uint64_t pcount, run_ns;
  struct slot *slot;
  uint64_t reads, signals;
  int poller;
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

// Reads whether one task is blocked, and its schedstat. Returns -1 if the task is gone.
// wchan is "0" while the task is running, runnable or waking.
static int sample_task(struct task *t) {
  char buf[640];
  if (read_small(t->wchan_fd, buf, sizeof buf) <= 0) return -1;
  t->blocked = strcmp(buf, "0") != 0;
  if (read_small(t->sched_fd, buf, sizeof buf) <= 0) return -1;
  unsigned long long run, wait, count;
  if (sscanf(buf, "%llu %llu %llu", &run, &wait, &count) != 3) return -1;
  t->run_ns = run;
  t->pcount = count;
  return 0;
}

static struct slot *slot_of(struct task *t) {
  if (t->slot && atomic_load(&t->slot->tid) == t->tid) return t->slot;
  int tid = t->tid;
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    if (atomic_load(&slots[i].tid) == tid) return &slots[i];
  }
  return NULL;
}

// Lists the process's threads (minus the controller). Returns 1 if the set changed since the last call.
static int list_tasks(void) {
  char buf[8192];
  int changed = 0;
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
        snprintf(path, sizeof path, "/proc/self/task/%d/wchan", tid);
        t->wchan_fd = open(path, O_RDONLY | O_CLOEXEC);
        snprintf(path, sizeof path, "/proc/self/task/%d/schedstat", tid);
        t->sched_fd = open(path, O_RDONLY | O_CLOEXEC);
        if (t->wchan_fd < 0 || t->sched_fd < 0) {
          if (t->wchan_fd >= 0) close(t->wchan_fd);
          if (t->sched_fd >= 0) close(t->sched_fd);
          continue;
        }
        ntasks++;
        changed = 1;
      }
      t->seen = generation;
    }
  }
  for (int i = 0; i < ntasks;) {
    if (tasks[i].seen != generation) {
      close(tasks[i].wchan_fd);
      close(tasks[i].sched_fd);
      tasks[i] = tasks[--ntasks];
      changed = 1;
    } else {
      i++;
    }
  }
  return changed;
}

static int is_poller(struct task *t) {
  struct slot *s = t->slot;
  if (!s) return 0;
  return atomic_load(&s->reads) - atomic_load(&s->reads_at_wait) >= cfg.poll_min ||
         atomic_load(&s->signals) - atomic_load(&s->signals_at_wait) >= cfg.signal_min;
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

// Ends every wait whose deadline has passed.
static void wake_due(void) {
  int64_t now = vtime();
  int n = atomic_load(&slot_count);
  for (int i = 0; i < n; i++) {
    struct slot *s = &slots[i];
    if (!atomic_load(&s->tid) || atomic_load(&s->deadline) > now || atomic_load(&s->woken)) continue;
    switch (atomic_load(&s->kind)) {
      case WAIT_WORD:
        atomic_fetch_add(&s->word, 1);
        raw_futex(&s->word, FUTEX_WAKE_PRIVATE, 1, NULL);
        atomic_store(&s->woken, 1);
        break;
      case WAIT_EVENTFD: {
        uint64_t one = 1;
        if (s->eventfd > 0 && write(s->eventfd, &one, sizeof one) == sizeof one) atomic_store(&s->woken, 1);
        break;
      }
      case WAIT_COND:
        // The waiter set cond while holding its mutex; owning that mutex here proves it is inside
        // pthread_cond_wait, so the broadcast cannot be lost.
        pthread_mutex_lock(&cond_lock);
        if (s->cond && pthread_mutex_trylock(s->mutex) == 0) {
          REAL(cond_broadcast)(s->cond);
          pthread_mutex_unlock(s->mutex);
          atomic_store(&s->woken, 1);
        }
        pthread_mutex_unlock(&cond_lock);
        break;
    }
  }
  pthread_mutex_lock(&timers_lock);
  int hwm = atomic_load(&timer_hwm);
  for (int fd = 0; fd < hwm; fd++) {
    if (timers[fd].armed && timers[fd].deadline <= now) max_fire(fd);
  }
  pthread_mutex_unlock(&timers_lock);
}

static void real_sleep_ns(int64_t n) {
  if (n <= 0) return;
  struct timespec t = ts(n);
  REAL(nanosleep)(&t, NULL);
}

static char task_name_buf[64];
static const char *task_name(int tid) {
  char path[64];
  snprintf(path, sizeof path, "/proc/self/task/%d/comm", tid);
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  task_name_buf[0] = 0;
  if (fd >= 0) {
    int n = read(fd, task_name_buf, sizeof task_name_buf - 1);
    if (n > 0) task_name_buf[n - 1] = 0;
    close(fd);
  }
  return task_name_buf;
}

static int last_blocker;

// One quiescence check. Two samples of every thread, `gap` real ns apart: the threads that are not
// sleeping must all be polling (clock reads or condition signals still rising), and every sleeping
// thread must still sleep without having run in between (schedstat timeslice count unchanged).
// A due wait whose thread stays blocked (a cond waiter whose mutex another sleeping thread holds)
// does not stop time: the target is the earliest deadline still ahead, as real time would reach it.
// Returns the virtual time to advance to, or NONE.
static int64_t quiescent_target(int *pollers_out, int *past_due_out) {
  stats.checks++;
  list_tasks();
  if (last_blocker) {
    struct task *t = find_task(last_blocker);
    if (t && sample_task(t) == 0 && !t->blocked) {
      t->slot = slot_of(t);
      if (!is_poller(t)) return NONE;
    }
  }
  int pollers = 0;
  for (int i = 0; i < ntasks; i++) {
    struct task *t = &tasks[i];
    if (sample_task(t) != 0) return NONE;
    t->slot = slot_of(t);
    t->poller = 0;
    if (t->blocked) continue;
    if (!is_poller(t)) {
      last_blocker = t->tid;
      return NONE;
    }
    t->poller = 1;
    t->reads = atomic_load(&t->slot->reads);
    t->signals = atomic_load(&t->slot->signals);
    pollers++;
  }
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
  if ((pollers || past_due) && gap < cfg.poll_gap) gap = cfg.poll_gap;
  real_sleep_ns(gap);
  struct task first[MAX_TASKS];
  int n = ntasks;
  memcpy(first, tasks, n * sizeof *tasks);
  if (list_tasks()) return NONE;
  for (int i = 0; i < n; i++) {
    struct task *t = find_task(first[i].tid);
    if (!t || sample_task(t) != 0) return NONE;
    if (first[i].poller) {
      struct slot *s = first[i].slot;
      if (atomic_load(&s->tid) != t->tid) return NONE;
      if (atomic_load(&s->reads) == first[i].reads && atomic_load(&s->signals) == first[i].signals) {
        last_blocker = t->tid;
        return NONE;
      }
      continue;
    }
    if (!t->blocked || t->pcount != first[i].pcount || t->run_ns != first[i].run_ns) {
      last_blocker = t->tid;
      return NONE;
    }
  }
  // Sleeping threads waited: their clock reads no longer count as polling.
  for (int i = 0; i < n; i++) {
    struct slot *s = first[i].slot;
    if (!first[i].poller && s && atomic_load(&s->tid) == first[i].tid) {
      atomic_store(&s->reads_at_wait, atomic_load(&s->reads));
      atomic_store(&s->signals_at_wait, atomic_load(&s->signals));
    }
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
    char line[256];
    int k = snprintf(line, sizeof line, "  %d %-16s %c pcount=%llu", t->tid, task_name(t->tid), t->blocked ? 'S' : 'R',
                     (unsigned long long)t->pcount);
    if (s) {
      int64_t d = atomic_load(&s->deadline);
      snprintf(line + k, sizeof line - k, " kind=%d woken=%d deadline=%s%.3f reads=%llu since_wait=%llu signals_since=%llu",
               atomic_load(&s->kind), atomic_load(&s->woken), d == NONE ? "none " : "", d == NONE ? 0.0 : (d - vtime()) / 1e6,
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
    if (tid && d != NONE && !find_task(tid)) logf_("  slot of gone thread %d kind=%d woken=%d deadline=%+.3f", tid,
                                                  atomic_load(&slots[i].kind), atomic_load(&slots[i].woken), (d - vtime()) / 1e6);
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
      logf_("  %d %s kind=%d woken=%d due %.3f ms ago", tid, task_name(tid), atomic_load(&slots[i].kind),
            atomic_load(&slots[i].woken), (now - d) / 1e6);
    }
  }
}

static int stats_fd = -1;
static int timeline_fd = -1;
static void write_stats(void) {
  if (timeline_fd >= 0) {
    char line[160];
    int k = snprintf(line, sizeof line, "%.3f %.6f %llu %llu %llu\n", real_now(CLOCK_REALTIME) / 1e9,
                     (vtime() - start_v) / 1e9, (unsigned long long)stats.idle_advances,
                     (unsigned long long)stats.poll_advances, (unsigned long long)stats.escapes);
    write(timeline_fd, line, k);
  }
  if (stats_fd < 0) return;
  char buf[512];
  int n = snprintf(buf, sizeof buf,
                   "pid %d\nvirtual_s %.6f\nreal_s %.6f\nidle_advances %llu %.3f\npoll_advances %llu %.3f\n"
                   "escapes %llu %.3f\nchecks %llu quiescent %llu past_due_advances %llu\nvnow_ns %lld\n",
                   getpid(), (vtime() - start_v) / 1e9, (real_now(CLOCK_MONOTONIC) - start_real) / 1e9,
                   (unsigned long long)stats.idle_advances, stats.idle_ns / 1e9,
                   (unsigned long long)stats.poll_advances, stats.poll_ns / 1e9,
                   (unsigned long long)stats.escapes, stats.escape_ns / 1e9,
                   (unsigned long long)stats.checks, (unsigned long long)stats.quiescent_checks, (unsigned long long)stats.past_due_advances,
                   (long long)vtime());
  pwrite(stats_fd, buf, n, 0);
  ftruncate(stats_fd, n);
}

static void *controller(void *unused) {
  (void)unused;
  controller_tid = gettid();
  sigset_t all;
  sigfillset(&all);
  pthread_sigmask(SIG_BLOCK, &all, NULL);
  task_dir_fd = open("/proc/self/task", O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  int64_t last_advance = real_now(CLOCK_MONOTONIC), last_watchdog = 0, last_stats = 0;
  for (;;) {
    uint32_t seen = atomic_load(&hint);
    wake_due();
    int pollers = 0, past_due = 0;
    int64_t target = quiescent_target(&pollers, &past_due);
    int64_t real = real_now(CLOCK_MONOTONIC);
    int64_t now = vtime();
    if (target != NONE && target > now) {
      if (past_due && ++stats.past_due_advances <= 20) log_past_due(now, target);
      atomic_store(&vnow, target);
      if (pollers) {
        stats.poll_advances++;
        stats.poll_ns += target - now;
      } else {
        stats.idle_advances++;
        stats.idle_ns += target - now;
      }
      wake_due();
      last_advance = real;
      continue;
    }
    if (real - last_advance > cfg.escape_after) {
      int64_t d = next_deadline(now);
      if (d != NONE) {
        int64_t step = d - now < cfg.escape_step ? d - now : cfg.escape_step;
        atomic_store(&vnow, now + step);
        stats.escapes++;
        stats.escape_ns += step;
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
    if (real - last_advance > cfg.watchdog && real - last_watchdog > cfg.watchdog) {
      log_blockers("virtual time stopped advancing");
      last_watchdog = real;
    }
    if (real - last_stats > 250 * MS) {
      write_stats();
      last_stats = real;
    }
    struct timespec t = ts(next_deadline(INT64_MIN) == NONE ? 5 * MS : 500000);
    raw_futex(&hint, FUTEX_WAIT_PRIVATE, seen, &t);
  }
  return NULL;
}

static int64_t env_int(const char *name, int64_t def) {
  const char *v = getenv(name);
  return v && *v ? strtoll(v, NULL, 10) : def;
}

static void child_after_fork(void) { mode = MODE_OFF; }

static void start_max_mode(void) {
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
  huge_timeout = env_int("VCLOCK_HUGE_TIMEOUT_S", 86400) * SEC;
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
  logf_("max mode: idle_ratio=%lld grace_cap=%lldus poll_min=%llu poll_step=%lldus escape=%lldms cond clock word %d bit %x",
        (long long)cfg.idle_ratio, (long long)cfg.grace_cap / 1000, (unsigned long long)cfg.poll_min,
        (long long)cfg.poll_step / 1000, (long long)cfg.escape_after / MS, cond_clock_word, cond_clock_bit);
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
  if (m && !strcmp(m, "max")) {
    if (is_final_engine() || getenv("VCLOCK_ANY_PROCESS")) start_max_mode();
    return;
  }
  const char *path = getenv("VCLOCK_FILE");
  if (path) start_page_mode(path);
}
