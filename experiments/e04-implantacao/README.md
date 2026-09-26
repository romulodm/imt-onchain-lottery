# E4: Deployment cost

**Paper:** Section 5.2, Table 3

## Command

```bash
npm run exp:deploy        # hardhat run experiments/scripts/e04-deployment.js
```

Deploys each complete contract and records the deployment gas and the size of
the runtime bytecode. The optimizer configuration can be set with
`OPTIMIZER_RUNS` (default `0`, optimizer disabled).

## Output

`data/raw/deployment.csv`: `contract, optimizer_runs, deploy_gas,
bytecode_bytes`

## Result

| Contract | Variant | Deployment gas | Bytecode (bytes) |
|---|---|---:|---:|
| `Lottery` | off-chain Merkle (baseline) | 3,268,535 | 14,389 |
| `LotteryIMT` | on-chain IMT (this work) | 4,688,197 | 20,962 |
| `LotteryArray` | explicit array | 3,265,029 | 13,827 |
| `LotteryIndexed` | indexed mapping | 3,206,430 | 13,553 |

The on-chain IMT adds 1,419,662 gas to deployment, which includes the liveness
and refund paths. The cost is paid once per round: it dilutes to 1,420 gas per
purchase in a round of 1,000 purchases, but dominates the budget of a round of
20. For this reason, the economic analysis ([E9](../e09-viabilidade-economica/))
amortizes deployment over the round instead of reporting it separately.
