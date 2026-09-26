# E2: Effect of the compiler optimizer

**Paper:** Section 5.2

## Question

The main results use the optimizer disabled, to isolate the structural
behavior of each storage strategy. E2 checks whether enabling the optimizer
changes the comparison between implementations, or only the absolute costs.

## Command

```bash
npm run exp:optimizer     # node experiments/scripts/e02-optimizer.js
```

The script re-runs case study 2 (1,000 tickets distributed among 1 to 1,000
buyers) with `runs` = 200, 1000 and 10000, and finally with the optimizer
disabled, so that `gas_buyers.csv` and the compiled artifacts end in the
reference configuration. The list of `runs` values can be set with
`E2_RUNS=200,1000,10000`.

## Output

`data/raw/optimizer.csv`: the columns of `gas_buyers.csv` preceded by
`optimizer_runs`. `optimizer_runs200.csv` keeps the `runs = 200` sweep in the
format of `gas_buyers.csv`. For each configuration, the script prints the cost
per purchase (least-squares slope) and the overhead of the on-chain IMT.

## Result

| Configuration | Baseline (gas/purchase) | On-chain IMT (gas/purchase) | Overhead |
|---|---:|---:|---:|
| optimizer disabled | 34,714 | 50,851 | 16,137 (46.5%) |
| `runs = 200` | 33,547 | 48,245 | 14,698 (43.8%) |
| `runs = 1000` | 33,448 | 48,061 | 14,613 (43.7%) |
| `runs = 10000` | 33,448 | 48,055 | 14,607 (43.7%) |

The optimizer lowers the absolute cost of every variant without shifting the
comparison: the relative overhead stays between 43.7% and 46.5%, and no
conclusion of the paper depends on the optimizer configuration.
