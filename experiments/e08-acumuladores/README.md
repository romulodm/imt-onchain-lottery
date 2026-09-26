# E8: Comparison with a hash-chain accumulator

**Paper:** Section 5.2

## Question

Is the per-purchase overhead of the on-chain IMT high or low compared with the
cheapest possible on-chain commitment to an ordered set? The reference point is
a hash-chain accumulator, `acc ← keccak256(acc ‖ leaf)`: constant state and a
single storage write per insertion, but no cheap inclusion proof, since proving
membership requires replaying the whole chain.

## Command

```bash
npm run exp:accumulators  # hardhat run experiments/scripts/e08-accumulators.js
```

Both structures are implemented on the same code base and measured with the
same number of insertions (`E8_SIZES`, default `64,4096`), because the first
insertions into the IMT occupy empty frontier positions and their mean differs
from that of a longer sequence.

## Output

`data/raw/accumulators.csv`: `structure, n, insert_gas_mean, proof_gas, state,
measurement, config`. The file also lists Tornado Cash and Semaphore as
reference structures without values (`~`); they are not used in the comparison,
because published figures come from different compiler and optimizer
configurations.

## Result

| Insertions | IMT insertion (mean) | Hash-chain insertion (mean) | Difference | IMT proof | Hash-chain proof |
|---:|---:|---:|---:|---:|---:|
| 64 | 38,953 | 36,486 | 6.8% | 87,364 | 103,650 |
| 4,096 | 36,916 | 35,983 | 2.6% | 87,376 | 5,248,950 |

The insertion cost of the IMT approaches that of a constant-state commitment as
the registry grows. What it adds is the proof: IMT membership is verified with
`D` hashes at a cost independent of the number of leaves, whereas the chain
must be reprocessed from the start, which is infeasible on-chain at any scale
of interest. The IMT proof cost varies by a few gas units between runs (87,352
to 87,376 gas at `D = 32`) and does not grow with the number of leaves.
