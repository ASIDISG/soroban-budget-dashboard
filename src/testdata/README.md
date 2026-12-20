# Test data

Real snapshots written by `soroban-budget-core`, copied unchanged from
<https://github.com/BudgetGate/soroban-budget-core/tree/main/testdata> at commit
`69bacafab9df7640bf31f7533ae734ab855bb1c9` (2026-12-17):

- `snapshot_testnet.json`: core's `testdata/snapshot_testnet.json`, measured on soroban-testnet
  from `fixture.json` (schema 2.0, `commit_sha` empty because the fixture calls the native-asset
  contract).
- `counter_snapshot_v1.json` and `counter_snapshot_v2.json`: core's
  `testdata/counter/snapshot_v1.json` and `snapshot_v2.json`, two measurements of the counter
  contract on soroban-testnet.

The numbers are real measurements, not invented examples. Core's own testdata README describes
how each file was captured.
