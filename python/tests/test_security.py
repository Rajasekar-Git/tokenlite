import json
import re
import unittest

import _src  # noqa: F401  (run from a checkout without installing)
from tokenlite.audit import compact_audit
from tokenlite.sonar import compact_sonar


def adv(title, id):
    return {"title": title, "url": f"https://github.com/advisories/{id}", "severity": "high"}


AUDIT = json.dumps({
    "auditReportVersion": 2,
    "vulnerabilities": {
        "lodash": {"name": "lodash", "severity": "high", "isDirect": False, "via": [adv("Prototype Pollution in lodash", "GHSA-1"), adv("lodash has Code Injection", "GHSA-2")], "range": "<4.17.21", "fixAvailable": True},
        "express": {"name": "express", "severity": "high", "isDirect": True, "via": ["body-parser"], "range": "4.0.0 - 4.21.0", "fixAvailable": {"name": "express", "version": "4.21.2", "isSemVerMajor": False}},
        "tar": {"name": "tar", "severity": "critical", "isDirect": False, "via": [adv("Arbitrary File Overwrite", "GHSA-3")], "range": "<=6.2.0", "fixAvailable": {"name": "@angular/cli", "version": "18.0.0", "isSemVerMajor": True}},
        "glob": {"name": "glob", "severity": "moderate", "isDirect": False, "via": [adv("ReDoS in glob", "GHSA-4")], "range": "<9", "fixAvailable": {"name": "@angular/cli", "version": "18.0.0", "isSemVerMajor": True}},
        "karma": {"name": "karma", "severity": "moderate", "isDirect": True, "via": ["glob"], "range": "*", "fixAvailable": False},
    },
    "metadata": {"vulnerabilities": {"info": 0, "low": 0, "moderate": 2, "high": 2, "critical": 1, "total": 5}},
}, indent=2)


def issue(rule, severity, file, line, message, **extra):
    i = {"rule": rule, "severity": severity, "component": f"shop:{file}", "line": line, "message": message, "type": "CODE_SMELL", "status": "OPEN"}
    i.update(extra)
    return {k: v for k, v in i.items() if v is not None}       # JSON.stringify leaves out undefined


PAGE1 = {"total": 5, "issues": [
    issue("typescript:S3776", "CRITICAL", "src/app/cart.ts", 40, "Refactor this function to reduce its Cognitive Complexity from 22 to the 15 allowed."),
    issue("typescript:S3776", "CRITICAL", "src/app/order.ts", 12, "Refactor this function to reduce its Cognitive Complexity from 18 to the 15 allowed."),
    issue("typescript:S1854", "MAJOR", "src/app/cart.ts", 7, 'Remove this useless assignment to variable "x".'),
    issue("typescript:S2068", "BLOCKER", "src/env.ts", 3, "Review this potentially hard-coded password.", type="VULNERABILITY"),
    issue("typescript:S1128", "MINOR", "src/app/a.ts", 1, "Remove this unused import.", status="CLOSED", resolution="FIXED"),
]}
PAGE2 = {"total": 1, "issues": [issue("typescript:S1854", "MAJOR", "src/app/order.ts", 9, 'Remove this useless assignment to variable "y".')]}
compact = lambda o: json.dumps(o, separators=(",", ":"), ensure_ascii=False)


class SecurityTest(unittest.TestCase):
    def test_audit_splits_safe_major_and_none(self):
        r = compact_audit(AUDIT)
        self.assertRegex(r["text"], r"5 vulnerable packages \(1 critical, 2 high, 2 moderate\)")
        self.assertRegex(r["text"], r"Safe to fix[\s\S]*lodash <4\.17\.21  Prototype Pollution in lodash \(\+1 more\)  \[indirect\]")
        self.assertRegex(r["text"], r"express .*through body-parser  \[direct\]")
        self.assertRegex(r["text"], r"MAJOR upgrade[\s\S]*upgrade @angular/cli@18\.0\.0 fixes 2 packages, incl\. critical tar")
        self.assertRegex(r["text"], r"Never npm audit fix --force")
        self.assertRegex(r["text"], r"No fix released yet[\s\S]*karma")
        self.assertEqual((r["safe"], r["major"], r["none"]), (2, 2, 1))

    def test_audit_explains_bad_input(self):
        with self.assertRaisesRegex(Exception, r"npm audit --json \| tokenlite audit"):
            compact_audit("found 0 vulnerabilities")
        self.assertRegex(compact_audit(compact({"vulnerabilities": {}, "metadata": {"vulnerabilities": {"total": 0}}}))["text"], r"Nothing to fix")

    def test_sonar_groups_by_rule_worst_first_across_pages(self):
        r = compact_sonar(json.dumps(PAGE1, indent=2, ensure_ascii=False) + "\n" + compact(PAGE2))
        lines = r["text"].split("\n")
        self.assertRegex(lines[0], r"Sonar: 5 open issues \(1 BLOCKER, 2 CRITICAL, 2 MAJOR\) in 3 files, 3 rules")
        self.assertRegex(r["text"], r"keeps behaviour the same")
        order = [l.split()[1] for l in lines if re.match(r"\S", l) and re.search(r":S\d+", l)]
        self.assertEqual(order, ["typescript:S2068", "typescript:S3776", "typescript:S1854"])
        self.assertRegex(r["text"], r"typescript:S3776 CODE_SMELL \(2×\)[^\n]*\n  src/app/cart\.ts:40, src/app/order\.ts:12")
        self.assertNotRegex(r["text"], r"S1128")                     # closed issues are left out

    def test_sonar_min_keeps_only_worst(self):
        r = compact_sonar(compact(PAGE1), min="critical")
        self.assertNotRegex(r["text"], r"S1854")
        self.assertRegex(r["text"], r"3 open issues")
        with self.assertRaisesRegex(Exception, r"Not Sonar JSON"):
            compact_sonar('{"foo": 1}')
        no_msg = {"issues": [issue("ts:S1", "MAJOR", "a.ts", 1, "A longer message"), issue("ts:S1", "MAJOR", "b.ts", 2, None)]}
        self.assertRegex(compact_sonar(compact(no_msg))["text"], r"\(2×\): A longer message")   # an issue without a message


if __name__ == "__main__":
    unittest.main()
