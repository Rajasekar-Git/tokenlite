import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

import _src  # noqa: F401  (run from a checkout without installing)
from tokenlite.diff import collapse_removals, compact_diff
from tokenlite.files import list_files
from tokenlite.init import apply, plan
from tokenlite.map import build_map
from tokenlite.pack import pack, slim
from tokenlite.trim import trim_log

d = None


def w(f, s):
    p = os.path.join(d, f)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="") as fh:
        fh.write(s)


def r(f):
    with open(os.path.join(d, f), encoding="utf-8", newline="") as fh:
        return fh.read()


def git(*a):
    subprocess.run(["git", *a], cwd=d, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def setUpModule():
    global d
    d = tempfile.mkdtemp(prefix="tokenlite-")
    w("src/app/cart/cart.component.ts", """import { Component } from '@angular/core';
// a comment that pack removes
@Component({ selector: 'app-cart', templateUrl: './cart.component.html' })
export class CartComponent {
  items: number[] = [];
  add(x: number): void { this.items.push(x); }
  total(): number { return this.items.reduce((a, b) => a + b, 0); }
}
""")
    w("src/app/cart/cart.service.ts", "import { Injectable } from '@angular/core';\n@Injectable({ providedIn: 'root' })\n"
      "export class CartService {\n  load() { return []; }\n}\nexport const MAX_ITEMS = 10;\n")
    w("src/app/cart/cart.component.spec.ts", "describe('x', () => {});\n")
    w("api/orders.py", "# orders module\nclass OrderService:\n    def __init__(self):\n        pass\n\n    def create(self, item):\n"
      "        return item\n\n    def _hidden(self):\n        pass\n\n\ndef list_orders():\n    return []\n")
    w("api/__init__.py", "")
    w("src/app/cart/cart.template.test.mjs", "export const t = 1;\n")
    w("node_modules/lib/index.js", "module.exports = 1;\n")
    w("package-lock.json", json.dumps({"lockfileVersion": 3, "packages": {}}, separators=(",", ":")))
    git("init", "-q"); git("add", "."); git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init")


def tearDownModule():
    shutil.rmtree(d, ignore_errors=True)


class ToolsTest(unittest.TestCase):
    def test_trim_groups_same_error_across_files(self):
        errs = [f"src/app/f{i}.ts:{i + 3}:5 - error TS2304: Cannot find name 'foo'." for i in range(40)]
        res = trim_log("\n".join(["building...", *errs, "Found 40 errors."]))
        self.assertRegex(res["text"], r"40× TS2304")
        self.assertRegex(res["text"], r"\(40 files\)")
        self.assertRegex(res["text"], r"Found 40 errors")
        self.assertLessEqual(sum("Cannot find name" in l for l in res["text"].split("\n")), 4, res["text"])
        self.assertLess(res["after"], res["before"] / 3)

    def test_trim_keeps_test_summary(self):
        log = "\n".join([*(f"  ✓ test {i}" for i in range(300)), "Tests:       1 failed, 299 passed, 300 total"])
        self.assertRegex(trim_log(log)["text"], r"Tests: +1 failed")

    def test_files_skip_node_modules_and_lockfiles(self):
        f = list_files(["."], d)
        self.assertIn("api/orders.py", f)
        self.assertFalse(any("node_modules" in x or "package-lock" in x for x in f))

    def test_map_shows_angular_and_python_not_tests(self):
        t = build_map(["."], root=d)["text"]
        self.assertRegex(t, re.compile(r"^src/app/cart/\n  cart\.component\.ts: component <app-cart> CartComponent\{add,total\}", re.M))
        self.assertRegex(t, r"service CartService\{load\}")
        self.assertRegex(t, r"const MAX_ITEMS")
        self.assertRegex(t, r"class OrderService\{__init__,create\}; def list_orders")
        self.assertNotRegex(t, r"spec\.ts")
        self.assertNotRegex(t, r"_hidden")

    def test_pack_strips_comments_and_respects_budget(self):
        self.assertNotRegex(slim("// x\nconst a = 1; // keep inline\n", "a.ts"), re.compile(r"^// x", re.M))
        self.assertRegex(slim("// x\nconst a = 1; // keep inline\n", "a.ts"), r"keep inline")
        res = pack(["src/app/cart"], root=d, budget=100000)
        self.assertRegex(res["text"], r"=== src/app/cart/cart.component.ts ===")
        self.assertNotRegex(res["text"], r"a comment that pack removes")
        self.assertRegex(pack(["."], root=d, budget=60)["text"], r"not included")
        one = pack(["api/orders.py"], root=d, budget=20)
        self.assertEqual(one["included"], 1)
        self.assertRegex(one["text"], r"raise --budget")

    def test_z_diff_leaves_out_lockfiles_and_whitespace(self):   # z: runs after the tests that read the first commit
        w("package-lock.json", json.dumps({"lockfileVersion": 3, "packages": {"a": {"version": "1.0.0"}}}, indent=2))
        w("api/orders.py", r("api/orders.py").replace("return []", 'return ["a"]'))
        w("src/app/cart/cart.service.ts", r("src/app/cart/cart.service.ts").replace("load()", "load( )").replace("\n", "  \n"))
        git("add", ".")
        res = compact_diff(cwd=d)
        self.assertRegex(res["text"], r'return \["a"\]')
        self.assertNotRegex(res["text"], r"lockfileVersion")
        self.assertRegex(res["text"], r"left out.*package-lock\.json")

    def test_init_writes_blocks_once_keeps_content(self):
        w("CLAUDE.md", "# My project\nKeep this line.\n")
        w(".claude/settings.json", json.dumps({"permissions": {"allow": ["Bash(npm test)"]}}))
        apply(plan(d))
        apply(plan(d))                                          # second run changes nothing
        md = r("CLAUDE.md")
        self.assertRegex(md, r"Keep this line")
        self.assertEqual(md.count("tokenlite:start"), 1)
        s = json.loads(r(".claude/settings.json"))
        self.assertEqual(s["permissions"]["allow"], ["Bash(npm test)"])
        self.assertIn("Read(./node_modules/**)", s["permissions"]["deny"])
        self.assertTrue(all(not st["changed"] for st in plan(d)))

    def test_diff_collapses_long_removed_blocks(self):
        big = "\n".join(["@@ -1,20 +1,1 @@", *(f"-old {i}" for i in range(20)), "+new"])
        self.assertRegex(collapse_removals(big), r"-old 2\n-  \.\.\. \(17 more removed lines\)\n\+new")
        self.assertEqual(collapse_removals("-a\n-b\n+c"), "-a\n-b\n+c")
        self.assertEqual(collapse_removals("--- a/x\n+++ b/x"), "--- a/x\n+++ b/x")

    def test_map_hides_test_and_empty_files(self):
        t = build_map(["."], root=d)["text"]
        self.assertNotRegex(t, re.compile(r"template\.test\.mjs|^  __init__\.py", re.M))
        self.assertRegex(t, r"1 file with nothing to list")
        self.assertRegex(build_map(["."], root=d, max_tokens=15)["text"], r"Narrow it: tokenlite map ")


if __name__ == "__main__":
    unittest.main()
