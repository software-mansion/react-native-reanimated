// LD_PRELOAD into the apksim adbd unit. In apksim_engine only, and only when NODRAW_JAR is set, it
// rewrites the engine's generated --config file before the launcher reads it: NODRAW_JAR goes first
// on the app classpath and rea.nodraw.Main becomes the main class (it then calls com.droidsim.Bootstrap).
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static char *slurp(const char *path, size_t *len) {
    FILE *f = fopen(path, "r");
    if (!f) return NULL;
    char *buf = NULL;
    size_t cap = 0, n = 0, r;
    do {
        if (n + 65536 > cap) buf = realloc(buf, cap = cap * 2 + 65536);
        r = fread(buf + n, 1, cap - n - 1, f);
        n += r;
    } while (r > 0);
    fclose(f);
    buf[n] = 0;
    *len = n;
    return buf;
}

__attribute__((constructor)) static void nodraw_inject(void) {
    const char *jar = getenv("NODRAW_JAR");
    char exe[4096];
    ssize_t e = readlink("/proc/self/exe", exe, sizeof exe - 1);
    if (!jar || e <= 0) return;
    exe[e] = 0;
    if (!strstr(exe, "/apksim_engine")) return;
    size_t len;
    char *cmd = slurp("/proc/self/cmdline", &len);
    if (!cmd) return;
    const char *conf = NULL;
    for (char *a = cmd; a < cmd + len; a += strlen(a) + 1)
        if (!strcmp(a, "--config") && a + strlen(a) + 1 < cmd + len) conf = a + strlen(a) + 1;
    char *text = conf ? slurp(conf, &len) : NULL;
    if (!text || strstr(text, "\nmain_class = rea.nodraw.Main\n")) { free(text); free(cmd); return; }
    char tmp[4096];
    snprintf(tmp, sizeof tmp, "%s.nodraw.%d", conf, getpid());
    FILE *out = fopen(tmp, "w");
    if (!out) { free(text); free(cmd); return; }
    for (char *line = text, *nl; *line; line = nl) {
        nl = strchr(line, '\n');
        nl = nl ? nl + 1 : line + strlen(line);
        if (!strncmp(line, "classpath = ", 12)) fprintf(out, "classpath = %s:%.*s", jar, (int)(nl - line - 12), line + 12);
        else if (!strncmp(line, "main_class = ", 13)) fputs("main_class = rea.nodraw.Main\n", out);
        else fwrite(line, 1, nl - line, out);
    }
    fclose(out);
    rename(tmp, conf);
    fprintf(stderr, "nodraw-inject: %s now starts rea.nodraw.Main\n", conf);
    free(text);
    free(cmd);
}
