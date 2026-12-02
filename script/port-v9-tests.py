#!/usr/bin/env python3
"""Generate test/v9/**.t.sol from the v8 suites: the same behaviour tests, run against HurdleVaultV9 (premium 0).
Regenerate with `python3 -I script/port-v9-tests.py`. Tests about the removed fee cap are dropped (script/v9-dropped-tests.txt);
their replacements are test/ExactPar.t.sol and test/WashBound.t.sol."""
import os, re
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = ["VaultFixture.sol", "HurdleVault.t.sol", "V2Features.t.sol", "V3Features.t.sol", "V4Features.t.sol", "V5Features.t.sol",
         "ConcentrationCarry.t.sol", "TwinCost.t.sol", "TwinOutOfRange.t.sol", "BranchCoverage.t.sol", "MutationKills.t.sol",
         "HurdleVaultNative.t.sol", "ProofClaims.t.sol", "Benchmark.t.sol", "BackedCurator.t.sol", "Replay.t.sol", "ParHistory.t.sol",
         "invariant/Handler.sol", "invariant/HurdleInvariant.t.sol", "invariant/NoiseNeutrality.t.sol", "invariant/BackedCuratorInvariant.t.sol", "audit/Audit2Regression.t.sol", "audit/Audit3Regression.t.sol", "audit/AuditPoC.t.sol", "audit/ShortfallPayout.t.sol"]
DROP = set(open(os.path.join(ROOT, "script/v9-dropped-tests.txt")).read().split())
# src contract -> (v9 file, v9 name)
SRC = {"HurdleVault": ("v9/HurdleVaultV9", "HurdleVaultV9"), "HurdleVaultFactory": ("v9/HurdleVaultFactoryV9", "HurdleVaultFactoryV9"),
       "HurdleVaultCode": ("v9/HurdleVaultCodeV9", "HurdleVaultCodeV9"), "BackedCurator": ("v9/BackedCuratorV9", None), "ParHistory": ("v9/ParHistoryV9", None)}
IDS = {"HurdleVault": "HurdleVaultV9", "HurdleVaultFactory": "HurdleVaultFactoryV9", "HurdleVaultCode": "HurdleVaultCodeV9",
       "BackedCurator": "BackedCuratorV9", "BackedCuratorFactory": "BackedCuratorFactoryV9", "IBackedVaultFactory": "IBackedVaultFactoryV9",
       "IBackedVault": "IBackedVaultV9", "ParHistory": "ParHistoryV9"}

def drop_fn(src, name):
    m = re.search(r"\n(    ///[^\n]*\n)*    function " + re.escape(name) + r"\(", src)
    if not m: return src
    i = src.index("{", m.end()); depth = 0
    for j in range(i, len(src)):
        if src[j] == "{": depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0: return src[:m.start()] + src[j + 1:]
    raise SystemExit("unbalanced " + name)

def strip_last_arg(call):
    # remove the last top-level argument of "(a, b(c, d), e)"
    depth = 0; last = None
    for k, ch in enumerate(call):
        if ch in "([": depth += 1
        elif ch in ")]": depth -= 1
        elif ch == "," and depth == 1: last = k
    return call[:last] + ")"

def fix_benchmarks(s):
    out = []; i = 0
    while True:
        m = re.compile(r"\.benchmark\(").search(s, i)
        if not m: out.append(s[i:]); break
        out.append(s[i:m.end() - 1]); j = m.end() - 1; depth = 0
        for k in range(j, len(s)):
            if s[k] == "(": depth += 1
            elif s[k] == ")":
                depth -= 1
                if depth == 0: break
        out.append(strip_last_arg(s[j:k + 1])); i = k + 1
    return "".join(out)

def add_premium(s):
    key = "new HurdleVaultV9("; out = []; i = 0
    while True:
        j = s.find(key, i)
        if j < 0: out.append(s[i:]); break
        k = j + len(key); depth = 1
        while depth:
            depth += {"(": 1, ")": -1}.get(s[k], 0); k += 1
        out.append(s[i:k - 1] + ", 0)"); i = k
    return "".join(out)

names = set()
srcs = {f: open(os.path.join(ROOT, "test", f)).read() for f in FILES}
for s in srcs.values():
    names |= set(re.findall(r"^(?:abstract )?(?:contract|library) (\w+)", s, re.M))
for f, s in srcs.items():
    for n in DROP: s = drop_fn(s, n)
    deep = "../" * (f.count("/") + 2)
    # imports of src files
    def imp(m):
        n = m.group(1)
        if n in SRC: return 'from "%ssrc/%s.sol"' % (deep, SRC[n][0])
        return 'from "%ssrc/%s.sol"' % (deep, n)
    s = re.sub(r'from "(?:\.\./)+src/([\w/]+)\.sol"', lambda m: imp(m), s)
    s = re.sub(r'from "(?:\.\./)+src/examples/(\w+)\.sol"', lambda m: 'from "%ssrc/examples/%s.sol"' % (deep, m.group(1)), s)
    s = re.sub(r'from "\./utils/', 'from "%stest/utils/' % deep if False else 'from "../utils/', s) if "/" not in f else re.sub(r'from "\.\./utils/', 'from "../../utils/', s)
    s = s.replace('from "./BackedCurator.t.sol"', 'from "./BackedCuratorV9.t.sol"').replace('from "./Replay.t.sol"', 'from "./ReplayV9.t.sol"')
    s = s.replace('from "./VaultFixture.sol"', 'from "./VaultFixtureV9.sol"').replace('from "../VaultFixture.sol"', 'from "../VaultFixtureV9.sol"')
    s = re.sub(r"import \{BackedCurator, BackedCuratorFactory, IBackedVaultFactory\} from", "import {BackedCurator, BackedCuratorFactory, IBackedVaultFactory} from", s)
    for k in sorted(IDS, key=len, reverse=True): s = re.sub(r"\b%s\b" % k, IDS[k], s)
    s = re.sub(r'from "([^"]*src/v9/)BackedCuratorV9.sol"', r'from "\1BackedCuratorV9.sol"', s)
    for n in sorted(names - set(IDS), key=len, reverse=True): s = re.sub(r"\b%s\b" % n, n + "V9", s)
    s = add_premium(s)
    s = re.sub(r"(\.create\(\w+, 2000, 200, 50, 600)(, OP|, operator_)", r"\1, 0\2", s)
    s = re.sub(r"(f\.create\(\w+, 2000, 200, 50, 600)\)", r"\1, 0)", s)
    s = fix_benchmarks(s)
    s = "\n".join(l for l in s.split("\n") if "feeCapBps(" not in l)
    out = os.path.join(ROOT, "test/v9", f.replace(".t.sol", "V9.t.sol") if f.endswith(".t.sol") else f[:-4] + "V9.sol")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, "w").write("// GENERATED by script/port-v9-tests.py from test/" + f + ". Do not edit.\n" + s)
print("ported", len(srcs), "files")
