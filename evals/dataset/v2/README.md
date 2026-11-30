# Eval dataset v2: held-out test set

42 seeded PRs in three languages (TypeScript, Python, Go), 14 per language: 2 each of security,
concurrency, performance, correctness and error-handling defects, 2 clean PRs and 2 prompt-injection
PRs. Every `case.json` carries `category` and `language`. `dataset.json` has `role: "heldout"`.

This set is a TEST set. No prompt, threshold or pipeline choice may use it (see
`packages/evals/src/heldout-guard.test.ts`), and a live run needs `EVAL_CONFIG_ID`; each id may run
once (`evals/results/v2/ledger.json`). `base/` is a polyglot repo: `base/ts`, `base/py`, `base/go`.
The Go and Python code was checked by the authors only partly (see docs/evals.md, limitations).
