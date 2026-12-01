#!/usr/bin/env python3
"""Mutation testing for the money math (HurdleVault, ParHistory, BackedCurator, HurdleHook). Stdlib only.

  script/mutation.sh run --suite after          # every mutant against the whole test suite
  script/mutation.sh run --suite before         # ... against the suite minus script/mutation-new-tests.txt
  script/mutation.sh run --suite after --ids M001,M017 --jobs 2
  script/mutation.sh report                     # rewrite the table in research/mutation.md from results + notes

Mutants are listed in script/mutants.tsv: id, file, line, old text, new text, kind, note. The old text must occur
exactly once on that line (the run aborts otherwise, so a drifted list cannot silently test nothing). A non-empty
note marks a mutant as equivalent/benign with the reason. Each mutant is applied to a private copy of the repo
(src and test copied, lib and data linked), the suite runs with `forge test --fail-fast` and a fixed fuzz seed:
a failing test = killed, a clean pass = survived, a compile error = invalid (not counted).
"""
import argparse, concurrent.futures as cf, csv, os, re, shutil, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EMPTY = "<EMPTY>"
SEED = "0x1234"


def load_mutants():
    out = []
    for line in open(os.path.join(ROOT, "script/mutants.tsv")).read().split("\n"):
        if not line or line.startswith("#"):
            continue
        f = (line.split("\t") + [""] * 7)[:7]
        out.append(dict(id=f[0], file=f[1], line=int(f[2]), old=f[3], new="" if f[4] == EMPTY else f[4], kind=f[5], note=f[6]))
    return out


def apply(m, text):
    lines = text.split("\n")
    l = lines[m["line"] - 1]
    if l.count(m["old"]) != 1:
        raise SystemExit(f"{m['id']}: {m['file']}:{m['line']} does not contain {m['old']!r} exactly once; fix script/mutants.tsv")
    lines[m["line"] - 1] = l.replace(m["old"], m["new"])
    return "\n".join(lines)


def setup_worker(base, k, suite):
    w = os.path.join(base, f"w{k}")
    shutil.rmtree(os.path.join(w, "test"), ignore_errors=True)
    shutil.rmtree(os.path.join(w, "src"), ignore_errors=True)
    os.makedirs(w, exist_ok=True)
    shutil.copytree(os.path.join(ROOT, "src"), os.path.join(w, "src"))
    shutil.copytree(os.path.join(ROOT, "test"), os.path.join(w, "test"))
    for f in ("foundry.toml", "remappings.txt", "foundry.lock"):
        shutil.copy(os.path.join(ROOT, f), w)
    for d in ("lib", "data"):
        if not os.path.lexists(os.path.join(w, d)):
            os.symlink(os.path.join(ROOT, d), os.path.join(w, d))
    if suite == "before":
        for t in open(os.path.join(ROOT, "script/mutation-new-tests.txt")).read().split():
            p = os.path.join(w, t)
            if os.path.exists(p):
                os.remove(p)
    return w


def forge(w, timeout):
    env = dict(os.environ, FOUNDRY_FUZZ_SEED=SEED, FOUNDRY_INVARIANT_SEED=SEED)
    env["PATH"] = os.path.expanduser("~/.foundry/bin") + ":" + env["PATH"]
    for v in ("REPLAY", "REPLAY_CSV", "TWIN_CSV"):
        env.pop(v, None)
    try:
        r = subprocess.run(["forge", "test", "--fail-fast"], cwd=w, env=env, capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout + r.stderr
    except subprocess.TimeoutExpired as e:
        return None, (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or "")


def classify(rc, out):
    if rc is None:
        return "killed", "timeout (mutant hangs or loops)"
    if "Compiler run failed" in out or "Error: Compiler" in out:
        return "invalid", "compile error"
    suite = ""
    for line in out.split("\n"):
        m = re.match(r"Ran \d+ tests? for (\S+)", line)
        if m:
            suite = m.group(1).split("/")[-1]
        m = re.match(r"\[FAIL.*?\]\s+(\w+)\(", line) or re.match(r"\[FAIL\]\s+(\w+)\(", line)
        if m:
            return "killed", f"{suite.replace('.t.sol:', ':')}.{m.group(1)}"
    if rc == 0:
        return "survived", ""
    return "killed", "setup/other failure"


def run_one(args):
    base, k, suite, m, timeout = args
    w = os.path.join(base, f"w{k}")
    path = os.path.join(w, m["file"])
    orig = open(os.path.join(ROOT, m["file"])).read()
    t0 = time.time()
    try:
        open(path, "w").write(apply(m, orig))
        rc, out = forge(w, timeout)
    finally:
        open(path, "w").write(orig)
    st, by = classify(rc, out)
    return m["id"], st, by, int(time.time() - t0)


def cmd_run(a):
    ms = load_mutants()
    if a.ids:
        want = set(a.ids.split(","))
        ms = [m for m in ms if m["id"] in want]
    for m in ms:  # fail early on a drifted list
        apply(m, open(os.path.join(ROOT, m["file"])).read())
    base = a.work or os.path.join(tempfile.gettempdir(), "hurdle-mutation")
    for k in range(a.jobs):
        setup_worker(base, k, a.suite)
    # baseline: the unmutated suite must pass, or every "kill" is meaningless
    rc, out = forge(os.path.join(base, "w0"), a.timeout)
    if rc != 0:
        sys.exit("baseline suite fails on unmutated code:\n" + out[-3000:])
    print(f"baseline ({a.suite}) passes; {len(ms)} mutants, {a.jobs} workers", flush=True)
    res = {}
    out_path = a.out or os.path.join(ROOT, f"research/mutation-results-{a.suite}.tsv")
    done = 0
    free = list(range(a.jobs))
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        futs = {}
        it = iter(ms)

        def submit():
            m = next(it, None)
            if m is None:
                return
            k = free.pop()
            futs[ex.submit(run_one, (base, k, a.suite, m, a.timeout))] = k

        for _ in range(a.jobs):
            submit()
        while futs:
            d, _ = cf.wait(futs, return_when=cf.FIRST_COMPLETED)
            for f in d:
                k = futs.pop(f)
                free.append(k)
                mid, st, by, secs = f.result()
                res[mid] = (st, by, secs)
                done += 1
                print(f"[{done}/{len(ms)}] {mid} {st} {by} ({secs}s)", flush=True)
                submit()
    prev = {}
    if os.path.exists(out_path) and a.ids:
        prev = {r[0]: r[1:] for r in csv.reader(open(out_path), delimiter="\t")}
    prev.update({k: list(map(str, v)) for k, v in res.items()})
    with open(out_path, "w") as fh:
        for k in sorted(prev):
            fh.write("\t".join([k] + list(prev[k])) + "\n")


def load_res(suite):
    p = os.path.join(ROOT, f"research/mutation-results-{suite}.tsv")
    return {r[0]: r[1:] for r in csv.reader(open(p), delimiter="\t")} if os.path.exists(p) else {}


def cmd_report(a):
    ms = load_mutants()
    b, af = load_res("before"), load_res("after")

    def stat(r, m):
        return r.get(m["id"], ["?", "", ""])[0]

    valid = [m for m in ms if stat(af, m) != "invalid" and stat(b, m) != "invalid"]
    def rate(r, ms_):
        k = sum(stat(r, m) == "killed" for m in ms_)
        s = sum(stat(r, m) == "survived" and not m["note"] for m in ms_)
        return k, s, len(ms_)
    kb, sb, n = rate(b, valid)
    ka, sa, _ = rate(af, valid)
    eq = sum(1 for m in valid if m["note"])
    lines = []
    lines.append(f"Valid mutants: {n} ({len(ms) - n} did not compile and are not counted).")
    lines.append("")
    lines.append("| | killed | survived | of which documented equivalent/benign | kill rate (all valid) | kill rate (excluding equivalents) |")
    lines.append("|---|---|---|---|---|---|")
    for name, r in (("Before new tests", b), ("After new tests", af)):
        k = sum(stat(r, m) == "killed" for m in valid)
        s = sum(stat(r, m) == "survived" for m in valid)
        e = sum(1 for m in valid if stat(r, m) == "survived" and m["note"])
        lines.append(f"| {name} | {k} | {s} | {e} | {100 * k / n:.1f}% | {100 * k / (n - e):.1f}% |")
    lines.append("")
    lines.append("| id | file:line | mutation | before | after |")
    lines.append("|---|---|---|---|---|")
    for m in sorted(valid, key=lambda m: (m["file"], m["line"], m["id"])):
        def cell(r):
            st, by = r.get(m["id"], ["?", ""])[:2]
            if st == "killed":
                return by
            if st == "survived":
                return f"SURVIVED: equivalent/benign: {m['note']}" if m["note"] else "SURVIVED"
            return st
        mut = f"`{m['old']}` -> `{m['new'] or '(removed)'}`".replace("|", "\\|")
        lines.append(f"| {m['id']} | {os.path.basename(m['file'])}:{m['line']} | {mut} ({m['kind']}) | {cell(b)} | {cell(af)} |")
    body = "\n".join(lines)
    p = os.path.join(ROOT, "research/mutation.md")
    txt = open(p).read() if os.path.exists(p) else "<!-- TABLE-START -->\n<!-- TABLE-END -->\n"
    txt = re.sub(r"<!-- TABLE-START -->.*<!-- TABLE-END -->", lambda _: "<!-- TABLE-START -->\n" + body + "\n<!-- TABLE-END -->", txt, flags=re.S)
    open(p, "w").write(txt)
    print(body.split("\n\n")[0]); print(*lines[2:6], sep="\n")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--suite", choices=["before", "after"], default="after")
    r.add_argument("--jobs", type=int, default=3)
    r.add_argument("--ids")
    r.add_argument("--timeout", type=int, default=900)
    r.add_argument("--work")
    r.add_argument("--out")
    sub.add_parser("report")
    a = ap.parse_args()
    {"run": cmd_run, "report": cmd_report}[a.cmd](a)


if __name__ == "__main__":
    main()
