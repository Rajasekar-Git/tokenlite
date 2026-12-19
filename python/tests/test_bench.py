"""Guards trim quality: every fixture must keep the lines that matter and save at least its minimum."""
import unittest

import _src  # noqa: F401  (run from a checkout without installing)
from fixtures import FIXTURES
from tokenlite.trim import trim_log


class BenchTest(unittest.TestCase):
    pass


def _bench(name, f):
    def test(self):
        r = trim_log(f["log"])
        for pattern in f["must"]:
            self.assertRegex(r["text"], pattern, f"{name}: lost {pattern}\n---\n{r['text']}")
        saving = 1 - r["after"] / r["before"]
        self.assertGreaterEqual(saving, f["min_saving"], f"{name}: saved {saving:.0%}, want {f['min_saving']:.0%}\n---\n{r['text']}")
    test.__doc__ = f"trim keeps what matters: {name}"
    return test


for _i, (_name, _f) in enumerate(FIXTURES.items()):
    setattr(BenchTest, f"test_trim_keeps_what_matters_{_i}", _bench(_name, _f))


if __name__ == "__main__":
    unittest.main()
