import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

import report
from helpers import Designer, run_case

HERE = Path(__file__).parent
CASES = json.loads((HERE / "dataset.json").read_text(encoding="utf-8"))
CACHE = HERE / "results" / "pipeline.json"


@pytest.fixture(scope="session")
def pipeline():
    """Runs customer form -> sketch -> budget once per case (EVAL_REUSE=1 reuses the last run)."""
    CACHE.parent.mkdir(exist_ok=True)
    if os.environ.get("EVAL_REUSE") == "1" and CACHE.exists():
        return {r["case"]["id"]: r for r in json.loads(CACHE.read_text(encoding="utf-8"))}
    d = Designer()
    with ThreadPoolExecutor(max_workers=int(os.environ.get("EVAL_WORKERS", "3"))) as ex:
        results = list(ex.map(lambda c: run_case(d, c), CASES))
    CACHE.write_text(json.dumps(results, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    return {r["case"]["id"]: r for r in results}


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    rep = outcome.get_result()
    if rep.when == "call" or (rep.when == "setup" and rep.outcome != "passed"):
        case = item.callspec.params.get("case_id", "") if hasattr(item, "callspec") else ""
        msg = ""
        if rep.outcome == "failed":
            err = call.excinfo.exconly() if call.excinfo else str(rep.longrepr)
            msg = err.splitlines()[0].removeprefix("AssertionError: ")  # primera línea, sin el prefijo en inglés
        report.add_test(item.nodeid, item.originalname, case, rep.outcome, msg)


def pytest_sessionfinish(session, exitstatus):
    pipe = {}
    if CACHE.exists():
        pipe = {r["case"]["id"]: r for r in json.loads(CACHE.read_text(encoding="utf-8"))}
    report.write(pipe)
    print(f"\nInforme: {report.RESULTS / 'report.html'}")


def pytest_generate_tests(metafunc):
    if "case_id" in metafunc.fixturenames:
        metafunc.parametrize("case_id", [c["id"] for c in CASES])
