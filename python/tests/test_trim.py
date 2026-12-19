import unittest

import _src  # noqa: F401  (run from a checkout without installing)
from tokenlite.trim import trim_log


class TrimTest(unittest.TestCase):
    def test_keeps_error_drops_noise(self):
        noise = "\n".join(f"compiling module {i}" for i in range(500))
        r = trim_log(f"{noise}\nsrc/app.ts:12:5 - error TS2322: Type 'string' is not assignable to type 'number'.\n{noise}")
        self.assertRegex(r["text"], r"TS2322")
        self.assertLess(r["after"], r["before"] / 10)

    def test_hides_frames_and_repeats(self):
        log = "\n".join(["Traceback (most recent call last):", '  File "/app/main.py", line 3, in <module>']
                        + ['  File "/usr/lib/python3/site-packages/x.py", line 1, in f'] * 20
                        + ["ValueError: bad input"] * 3)
        r = trim_log(log)
        self.assertRegex(r["text"], r"main\.py")
        self.assertRegex(r["text"], r"library stack frames hidden")
        self.assertRegex(r["text"], r"3× ValueError: bad input")

    def test_no_errors_keeps_head_and_tail(self):
        r = trim_log("\n".join(f"line {i}" for i in range(300)))
        self.assertRegex(r["text"], r"line 0")
        self.assertRegex(r["text"], r"line 299")
        self.assertNotRegex(r["text"], r"line 150\n")
        self.assertRegex(trim_log("\n".join(f"line {i}" for i in range(30)))["text"], r"line 29")

    def test_never_bigger(self):
        self.assertEqual(trim_log("one line")["text"], "one line")


if __name__ == "__main__":
    unittest.main()
