import unittest

from tokenlite.trim import trim_log


class TrimTest(unittest.TestCase):
    def test_keeps_error_drops_noise(self):
        noise = "\n".join(f"compiling module {i}" for i in range(500))
        r = trim_log(f"{noise}\nsrc/app.ts:12:5 - error TS2322: bad type\n{noise}")
        self.assertIn("TS2322", r["text"])
        self.assertLess(r["after"], r["before"] / 10)

    def test_hides_frames_and_repeats(self):
        log = "\n".join(["Traceback (most recent call last):", '  File "/app/main.py", line 3, in <module>']
                        + ['  File "/usr/lib/python3/site-packages/x.py", line 1, in f'] * 20
                        + ["ValueError: bad input"] * 3)
        r = trim_log(log)
        self.assertIn("main.py", r["text"])
        self.assertIn("library stack frames hidden", r["text"])
        self.assertIn("same line 2 more times", r["text"])

    def test_never_bigger(self):
        r = trim_log("one line")
        self.assertEqual(r["text"], "one line")


if __name__ == "__main__":
    unittest.main()
