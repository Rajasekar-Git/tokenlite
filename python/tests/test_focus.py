"""pack --focus. The fixtures and the expected hashes are the same in node/test/focus.test.js: equal hashes there and
here mean both implementations give byte-identical output."""
import hashlib
import os
import shutil
import sys
import tempfile
import unittest

import _src  # noqa: F401  (run from a checkout without installing)
from tokenlite.focus import focus_from_text, name_parts, parse_focus, plain_words
from tokenlite.pack import pack

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _pack_fixture import OLD_PACK  # noqa: E402


def py_fixture():
    """30 filler functions, then a class, then the function the task is about: at the very end."""
    out = ['"""Wages helpers."""\nimport datetime\n\nRATE = 2\n\n\ndef to_paise(x):\n    return int(round(x * 100))\n\n\n']
    for i in range(30):
        out.append(f"def filler_{i}(a, b=1):\n" + "".join(f"    x{j} = a * {j} + b  # step {j}\n" for j in range(6)) + "    return a\n\n\n")
    out.append("class Sheet:\n    \"\"\"One week.\"\"\"\n\n    def __init__(self, rows):\n        self.rows = rows\n\n"
               "    def total(self):\n        return sum(self.rows)\n\n\n")
    out.append('def weekly_csv(rows, sep=","):\n    """The CSV download of a week."""\n    lines = []\n'
               "    for r in rows:\n        lines.append(sep.join([r['name'], str(to_paise(r['net']) * RATE)]))\n"
               '    return "\\n".join(lines)\n')
    return "".join(out)


def ts_fixture():
    out = ["import { Injectable } from '@angular/core';\n\n@Injectable({ providedIn: 'root' })\nexport class WagesService {\n"
           "  private rows: number[] = [];\n\n  toPaise(x: number): number {\n    return Math.round(x * 100);\n  }\n\n"]
    for i in range(30):
        out.append(f"  filler{i}(a: number, b = 1): number {{\n" + "".join(f"    const x{j} = a * {j} + b; // step {j}\n" for j in range(6))
                   + "    return a;\n  }\n\n")
    out.append("  weeklyCsv(sep = ','): string {\n    return this.rows.map((r) => String(this.toPaise(r))).join(sep);\n  }\n}\n")
    return "".join(out)


def sha(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:16]


d = None


def setUpModule():
    global d
    d = tempfile.mkdtemp(prefix="tokenlite-focus-")
    for name, text in (("wages.py", py_fixture()), ("wages.service.ts", ts_fixture())):
        with open(os.path.join(d, name), "w", encoding="utf-8", newline="") as fh:
            fh.write(text)


def tearDownModule():
    shutil.rmtree(d, ignore_errors=True)


class FocusTest(unittest.TestCase):
    def test_python_keeps_the_focused_function_at_the_end(self):
        r = pack(["wages.py"], root=d, budget=600, focus=["weekly_csv"])
        t = r["text"]
        self.assertIn("(focused on weekly_csv: 2 of 34 functions whole, the rest as signatures", t)
        self.assertIn('    return "\\n".join(lines)', t)                          # the last line of the file is there
        self.assertIn("def to_paise(x):\n    return int(round(x * 100))", t)   # and the function it calls, whole
        self.assertIn("def filler_7(a, b=1): ...", t)
        self.assertIn("# … 32 outlined (not focused) …", t)
        self.assertIn("class Sheet:\n    \"\"\"One week.\"\"\"\n    def __init__(self, rows): ...\n    def total(self): ...\ndef weekly_csv(", t)
        self.assertEqual(sha(t), "a852a8684007b91b")

    def test_typescript_methods(self):
        r = pack(["wages.service.ts"], root=d, budget=500, focus=parse_focus("weeklyCsv"))
        t = r["text"]
        self.assertIn("  weeklyCsv(sep = ','): string {\n    return this.rows.map((r) => String(this.toPaise(r))).join(sep);\n  }\n}", t)
        self.assertIn("  toPaise(x: number): number {\n    return Math.round(x * 100);\n  }", t)
        self.assertIn("  filler3(a: number, b = 1): number { ... }", t)
        self.assertIn("@Injectable({ providedIn: 'root' })\nexport class WagesService {", t)
        self.assertEqual(sha(t), "b6a67b7c5d7401b6")

    def test_output_is_under_the_budget(self):
        for budget in (300, 600, 1500):
            for f, w in (("wages.py", ["weekly_csv"]), ("wages.service.ts", ["weeklyCsv"])):
                r = pack([f], root=d, budget=budget, focus=w)
                self.assertLessEqual(r["after"], budget, (f, budget))
                self.assertLess(r["after"], r["before"])

    def test_no_match_falls_back_to_the_head_cut_and_says_so(self):
        r = pack(["wages.py"], root=d, budget=600, focus=["no_such_thing"])
        self.assertRegex(r["text"], r"^=== wages\.py \(first 540 of ~\d+ tokens; raise --budget for all of it; --focus matched nothing here\) ===\n")
        old = OLD_PACK(["wages.py"], 600, d)["text"]
        self.assertEqual(r["text"].split("\n", 1)[1], old.split("\n", 1)[1])

    def test_without_focus_output_is_unchanged(self):
        for targets, budget in ((["wages.py"], 600), (["."], 600), (["."], 100000), (["wages.service.ts", "wages.py"], 1500)):
            old = OLD_PACK(targets, budget, d)
            self.assertEqual(pack(targets, root=d, budget=budget), old)
            self.assertEqual(pack(targets, root=d, budget=budget, focus=[]), old)
        self.assertEqual(sha(pack(["."], root=d, budget=600)["text"]), "d19d9da7c6377ed7")

    def test_focus_words_from_a_task_text(self):
        text = ("Fix `week_sheet()` in billing/wages.py: csvResponse breaks, see docs.customer_statement and audit.diff.\n"
                "Plain words, numbers like 12.500 and file names like app.ts are not names.")
        self.assertEqual(focus_from_text(text), ["week_sheet", "csvResponse", "customer_statement", "diff"])
        self.assertEqual(parse_focus("week_sheet, csvResponse  Week_Sheet x"), ["week_sheet", "csvResponse"])

    def test_plain_task_words_match_names_only(self):
        r = pack(["wages.py"], root=d, budget=600, names=["weekly", "csv"])
        self.assertIn("(focused on weekly, csv: 2 of 34 functions whole", r["text"])
        self.assertIn('    return "\\n".join(lines)', r["text"])
        self.assertEqual(sha(r["text"]), "7323dd69b354610d")
        t = pack(["wages.service.ts"], root=d, budget=500, names=["csv"])["text"]
        self.assertIn("  weeklyCsv(sep = ','): string {\n    return this.rows", t)
        lines_only = pack(["wages.py"], root=d, budget=600, names=["lines"])      # only in a body, never a name
        self.assertIn("--focus matched nothing here", lines_only["text"])
        self.assertEqual(plain_words("The weekly wages page needs a CSV download again: `week_sheet`", ["week_sheet"]),
                         ["weekly", "wages", "download", "week", "sheet"])
        self.assertEqual(name_parts("weeklyCSVExport"), ["weekly", "csv", "export"])
        self.assertEqual(name_parts("week_sheet2"), ["week", "sheet", "2"])


if __name__ == "__main__":
    unittest.main()
