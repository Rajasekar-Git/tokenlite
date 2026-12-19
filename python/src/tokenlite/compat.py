"""Small JavaScript look-alikes, so the Python output matches the Node version byte for byte."""
import math
import unicodedata

# ASCII in the order of ICU's root collation (what Node's localeCompare uses); a letter and its capital share a place.
_ORDER = "\t _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz"
_PRIMARY = {c: i for i, c in enumerate(_ORDER)}


def locale_key(s):
    """Sort key close to JavaScript's a.localeCompare(b): punctuation before digits before letters,
    case only breaks ties. Exact for ASCII; other characters sort by their base letter after ASCII."""
    primary, tertiary = [], []
    for c in s:
        base = unicodedata.normalize("NFD", c)[0].lower()
        if base in _PRIMARY:
            primary.append(_PRIMARY[base])
        elif ord(base) < 32 or unicodedata.category(base) == "Mn":
            continue                                   # ignorable, like control characters in ICU
        else:
            primary.append(1000 + ord(base))
        tertiary.append(1 if c != c.lower() else 0)
    return tuple(primary), tuple(tertiary)


def truthy(x):
    """JavaScript truthiness: {} and [] are true; None, False, 0, NaN and "" are false."""
    if x is None or x is False or x == "":
        return False
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return x == x and x != 0
    return True


def js_str(x):
    """String(x) for values that come out of JSON."""
    if x is None:
        return "null"
    if isinstance(x, bool):
        return "true" if x else "false"
    if isinstance(x, float):
        if math.isnan(x):
            return "NaN"
        if math.isinf(x):
            return "Infinity" if x > 0 else "-Infinity"
        return str(int(x)) if x.is_integer() and abs(x) < 1e21 else repr(x)
    if isinstance(x, dict):
        return "[object Object]"
    if isinstance(x, list):
        return ",".join("" if v is None else js_str(v) for v in x)
    return str(x)


def u16len(s):
    """JavaScript string length (UTF-16 units)."""
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def slice_end(n):
    """A JavaScript slice end (NaN, Infinity or a fraction) as a Python one."""
    if isinstance(n, float):
        if math.isnan(n):
            return 0
        if math.isinf(n):
            return None if n > 0 else 0
    return int(n)
