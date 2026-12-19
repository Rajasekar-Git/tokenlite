"""Realistic (synthetic) build and test logs, the same as node/test/fixtures.js.
Each lists the lines an AI must still see after trimming."""


def rep(n, f):
    return "\n".join(f(i) for i in range(n))


FIXTURES = {
    "angular build (ng build)": {
        "log": "> ng build --configuration development\n"
        + rep(120, lambda i: f"- Generating browser application bundles (phase: building)... {i}%") + "\n"
        + rep(30, lambda i: f"Error: src/app/features/f{i}/f{i}.component.ts:{10 + i}:7 - error TS2339: Property 'total' does not exist on type 'CartState'.\n"
              f"\n{10 + i}       this.total = this.state.total;\n          ~~~~~") + "\n"
        + "Error: src/app/app.config.ts:12:3 - error NG8001: 'app-header' is not a known element.\n"
        + rep(40, lambda i: f"chunk (main) main.js (main) {100 + i} kB [initial] [rendered]") + "\n"
        + "Build at: 2026-12-19T03:10:00.000Z - Hash: 1a2b3c - Time: 9123ms",
        "must": [r"TS2339", r"30× TS2339", r"NG8001", r"app-header", r"Build at:"],
        "min_saving": 0.8,
    },
    "jest / karma failure": {
        "log": rep(200, lambda i: f"  ✓ renders row {i} ({i % 7} ms)") + """
  ✕ applies the discount (12 ms)

  ● CartService › applies the discount

    expect(received).toBe(expected) // Object.is equality

    Expected: 90
    Received: 100

      at Object.<anonymous> (src/app/cart/cart.service.spec.ts:42:31)
""" + rep(12, lambda i: f"      at node_modules/jest-circus/build/utils.js:{300 + i}:28") + """

Test Suites: 1 failed, 24 passed, 25 total
Tests:       1 failed, 200 passed, 201 total""",
        "must": [r"applies the discount", r"Expected: 90", r"Received: 100", r"cart\.service\.spec\.ts:42", r"Tests: +1 failed"],
        "min_saving": 0.8,
    },
    "pytest failure": {
        "log": """============================= test session starts ==============================
platform linux -- Python 3.12.3, pytest-8.3.0
collected 312 items

""" + rep(40, lambda i: f"tests/test_m{i}.py ........................ [ {str(i * 2).rjust(2)}%]") + """
tests/test_orders.py ...F....

=================================== FAILURES ===================================
_____________________________ test_create_order ______________________________

    def test_create_order(client):
>       assert client.post("/orders", json={"qty": 2}).status_code == 201
E       assert 422 == 201
E        +  where 422 = <Response [422]>.status_code

tests/test_orders.py:18: AssertionError
""" + rep(15, lambda i: f"/usr/lib/python3.12/site-packages/starlette/routing.py:{700 + i}: in app") + """
=========================== short test summary info ============================
FAILED tests/test_orders.py::test_create_order - assert 422 == 201
======================== 1 failed, 311 passed in 9.81s =========================""",
        "must": [r"assert 422 == 201", r"test_orders\.py:18", r"FAILED tests/test_orders\.py::test_create_order", r"1 failed, 311 passed"],
        "min_saving": 0.6,
    },
    "eslint": {
        "log": rep(25, lambda i: f"/repo/src/app/a{i}.ts\n  {i + 3}:10  error  'x' is defined but never used  @typescript-eslint/no-unused-vars") + """

/repo/src/app/main.ts
  4:1  error  Unexpected console statement  no-console

✖ 26 problems (26 errors, 0 warnings)""",
        "must": [r"25× .*no-unused-vars|is defined but never used", r"no-console", r"26 problems"],
        "min_saving": 0.5,
    },
}
