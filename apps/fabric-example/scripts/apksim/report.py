"""Summaries of the apksim prototype workflow.

report.py job <job name> <out dir> <library...>   writes <out dir>/result.json and a job summary
report.py compare <dir with result.json files>     prints one table of every job next to the laptop numbers
"""

import glob
import json
import os
import platform
import re
import sys

MB = 1024 * 1024

# xps (4 cores / 8 threads, 16 GB), 2026-12-14, mean of two repeats: apksim-eval/cpu/REPORT.md. Bundle Mode build,
# short runs, emulator with a 1080x2400 screen, so the suites and the emulator's screen differ from CI.
LAPTOP = {
    'emulator': {
        'boot': {'wall_s': 28.6, 'cpu_s': 70.5},
        'self-tests': {'run_s': 11.1, 'test_cpu_s': 60.4, 'peak_mb': 3954},
        'worklets': {'run_s': 99.2, 'test_cpu_s': 428.4, 'peak_mb': 3803},
        'reanimated': {'run_s': 640.1, 'test_cpu_s': 3175.8, 'peak_mb': 4090},
    },
    'apksim': {
        'boot': {'wall_s': 1.2},
        'self-tests': {'run_s': 9.9, 'test_cpu_s': 5.0, 'peak_mb': 326},
        'worklets': {'run_s': 84.5, 'test_cpu_s': 42.8, 'peak_mb': 465},
        'reanimated': {'run_s': 575.9, 'test_cpu_s': 201.1, 'peak_mb': 828},
    },
    'apksim-fast': {
        'self-tests': {'run_s': 2.3, 'test_cpu_s': 2.8, 'peak_mb': 287},
        'worklets': {'run_s': 21.2, 'test_cpu_s': 36.5, 'peak_mb': 398},
        'reanimated': {'run_s': 77.7, 'test_cpu_s': 97.2, 'peak_mb': 400},
    },
}


def read_marks(path):
    marks = {}
    if not os.path.exists(path):
        return marks
    for line in open(path):
        label, *fields = line.split()
        values = dict(field.split('=', 1) for field in fields)
        marks[label] = {key: float(value) for key, value in values.items()}
    return marks


def cpu_between(marks, start, end):
    if start not in marks or end not in marks:
        return None
    a, b = marks[start], marks[end]
    return {
        'wall_s': round(b['t'] - a['t'], 2),
        'cpu_s': round((b['usage_usec'] - a['usage_usec']) / 1e6, 1),
        'user_s': round((b['user_usec'] - a['user_usec']) / 1e6, 1),
        'sys_s': round((b['system_usec'] - a['system_usec']) / 1e6, 1),
    }


def sampled_peak_mb(path, start, end):
    if not os.path.exists(path):
        return None
    peak = 0
    for line in open(path):
        t, current = line.split()
        if start <= float(t) <= end:
            peak = max(peak, int(current))
    return round(peak / MB)


def suite(out, lib):
    marks = read_marks(f'{out}/{lib}.marks')
    log = open(f'{out}/{lib}.log', errors='replace').read() if os.path.exists(f'{out}/{lib}.log') else ''
    status_path = f'{out}/{lib}.status'
    result = {
        'library': lib,
        'status': int(open(status_path).read()) if os.path.exists(status_path) else None,
    }
    counts = re.search(r'passed: (\d+), failed: (\d+), skipped: (\d+)', log)
    if counts:
        result.update(zip(('passed', 'failed', 'skipped'), map(int, counts.groups())))
    run = re.search(r'run finished in ([\d.]+)s', log)
    result['run_s'] = float(run.group(1)) if run else None
    failing = log.split('[runtime-tests] Failed tests:', 1)
    result['failed_tests'] = re.findall(r'^  • (.*)$', failing[1], re.M) if len(failing) == 2 else []
    test = cpu_between(marks, 'test_start', 'test_end')
    whole = cpu_between(marks, 'begin', 'end')
    result['test_cpu'] = test
    result['driver'] = whole
    if 'begin' in marks and 'end' in marks:
        result['peak_mb'] = sampled_peak_mb(f'{out}/{lib}.mem', marks['begin']['t'], marks['end']['t'] + 1)
        result['cgroup_peak_mb'] = round(marks['end']['mem_peak'] / MB)
    if 'start' in marks:
        result['ready'] = cpu_between(marks, 'start', 'ready')
    return result


def environment():
    mem = next(line for line in open('/proc/meminfo') if line.startswith('MemTotal'))
    return {
        'cpus': os.cpu_count(),
        'mem_gb': round(int(mem.split()[1]) / 1024 / 1024, 1),
        'kernel': platform.release(),
        'android_cli': os.environ.get('ANDROID_CLI_VERSION', ''),
        'apksim': os.environ.get('APKSIM_VERSION', ''),
    }


def job(name, out, libs):
    suites = {lib: suite(out, lib) for lib in libs}
    boot_marks = read_marks(f'{out}/boot.marks')
    if boot_marks:
        boot = cpu_between(boot_marks, 'start', 'booted')
        device_total = cpu_between(boot_marks, 'start', 'finish')
    else:
        first = suites[libs[0]]
        boot = first.get('ready')
        parts = [cpu_between(read_marks(f'{out}/{lib}.marks'), 'start', 'end') for lib in libs]
        parts = [part for part in parts if part]
        device_total = {key: round(sum(part[key] for part in parts), 1) for key in ('wall_s', 'cpu_s')} if parts else None
    result = {'job': name, 'env': environment(), 'boot': boot, 'device_total': device_total, 'suites': suites}
    os.makedirs(out, exist_ok=True)
    json.dump(result, open(f'{out}/result.json', 'w'), indent=2)
    summary(job_markdown(result))
    print(json.dumps(result, indent=2))


def fmt(value, digits=1):
    if value is None:
        return '–'
    return f'{value:.{digits}f}' if isinstance(value, float) else str(value)


def outcome(s):
    if 'passed' not in s:
        return 'no result'
    return f"{s['passed']} / {s['failed']} / {s['skipped']}"


def job_markdown(result):
    env = result['env']
    lines = [
        f"### {result['job']}",
        '',
        f"Runner: {env['cpus']} CPUs, {env['mem_gb']} GB, kernel {env['kernel']}."
        + (f" Android CLI {env['android_cli']}, {env['apksim']}." if env['android_cli'] else ''),
        '',
    ]
    boot, total = result['boot'], result['device_total']
    if boot:
        lines.append(f"Boot (to ready): {fmt(boot['wall_s'])} s wall, {fmt(boot.get('cpu_s'))} s CPU.")
    if total:
        lines.append(f"Device CPU, boot to last suite: {fmt(total['cpu_s'])} s over {fmt(total['wall_s'])} s.")
    lines += [
        '',
        '| Library | pass / fail / skip | run s | driver wall s | test CPU s (user / sys) | device CPU, whole driver run s | peak MB |',
        '|---|---|---|---|---|---|---|',
    ]
    for lib, s in result['suites'].items():
        test, whole = s.get('test_cpu') or {}, s.get('driver') or {}
        lines.append(
            f"| {lib} | {outcome(s)} | {fmt(s.get('run_s'))} | {fmt(whole.get('wall_s'))} | "
            f"{fmt(test.get('cpu_s'))} ({fmt(test.get('user_s'))} / {fmt(test.get('sys_s'))}) | "
            f"{fmt(whole.get('cpu_s'))} | {fmt(s.get('peak_mb'))} |"
        )
    for lib, s in result['suites'].items():
        if s['failed_tests']:
            lines += ['', f'Failed in {lib}:', *[f'- {name}' for name in s['failed_tests']]]
    return '\n'.join(lines) + '\n'


def summary(text):
    path = os.environ.get('GITHUB_STEP_SUMMARY')
    if path:
        with open(path, 'a') as f:
            f.write(text + '\n')


def compare(directory):
    results = {}
    for path in sorted(glob.glob(f'{directory}/**/result.json', recursive=True)):
        result = json.load(open(path))
        results[result['job']] = result
    jobs = [job for job in ('emulator', 'apksim', 'apksim-fast', 'apksim-skip') if job in results]
    lines = [
        '### apksim vs emulator on CI (laptop numbers in brackets: Bundle Mode short runs, 1080x2400 emulator)',
        '',
        '| Library | metric | ' + ' | '.join(jobs) + ' |',
        '|---|---|' + '---|' * len(jobs),
    ]

    def cell(job, lib, key, value, digits=1):
        reference = LAPTOP.get(job, {}).get(lib, {}).get(key)
        return fmt(value, digits) + (f' [{fmt(float(reference), digits)}]' if reference is not None else '')

    boots = []
    for job in jobs:
        boot = results[job]['boot'] or {}
        boots.append(f"{cell(job, 'boot', 'wall_s', boot.get('wall_s'))} s / {cell(job, 'boot', 'cpu_s', boot.get('cpu_s'))} s CPU")
    lines.append('| boot | wall / CPU | ' + ' | '.join(boots) + ' |')
    totals = [fmt((results[job]['device_total'] or {}).get('cpu_s')) for job in jobs]
    lines.append('| all | device CPU s, boot to end | ' + ' | '.join(totals) + ' |')
    libraries = []
    for job in jobs:
        libraries += [lib for lib in results[job]['suites'] if lib not in libraries]
    for lib in libraries:
        rows = {
            'pass / fail / skip': [],
            'run s': [],
            'test CPU s': [],
            'driver-run CPU s': [],
            'peak MB': [],
        }
        for job in jobs:
            s = results[job]['suites'].get(lib, {})
            rows['pass / fail / skip'].append(outcome(s) if s else '–')
            rows['run s'].append(cell(job, lib, 'run_s', s.get('run_s')))
            rows['test CPU s'].append(cell(job, lib, 'test_cpu_s', (s.get('test_cpu') or {}).get('cpu_s')))
            rows['driver-run CPU s'].append(fmt((s.get('driver') or {}).get('cpu_s')))
            rows['peak MB'].append(cell(job, lib, 'peak_mb', s.get('peak_mb'), 0))
        for metric, cells in rows.items():
            lines.append(f'| {lib} | {metric} | ' + ' | '.join(cells) + ' |')
    lines.append('')
    for lib in libraries:
        failed = {job: set(results[job]['suites'].get(lib, {}).get('failed_tests', [])) for job in jobs}
        if any(failed.values()):
            lines.append(f'Failed in {lib}:')
            for job in jobs:
                lines.append(f"- {job}: {', '.join(sorted(failed[job])) or 'none'}")
    text = '\n'.join(lines) + '\n'
    summary(text)
    print(text)


if __name__ == '__main__':
    if sys.argv[1] == 'job':
        job(sys.argv[2], sys.argv[3], sys.argv[4:])
    elif sys.argv[1] == 'compare':
        compare(sys.argv[2])
