# E5: Empirical amortized insertion cost

**Paper:** Section 5.2, Figure 7

## Question

The IMT is chosen for its amortized constant insertion: an insertion updates
`k` levels with probability `2^-k`, because the number of levels is determined
by the trailing bits of the leaf index (Section 4.2). E5 confronts that
distribution with measured gas and reports the tail, which is what a gas limit
has to accommodate.

## Command

```bash
npm run exp:amortized     # hardhat run experiments/scripts/e05-amortized.js
```

Performs 4,096 consecutive insertions into the isolated IMT core
(`IMTHarness`, `D = 32`) and records, for each one, the number of levels
updated and the gas used. The number of insertions can be set with
`E5_INSERTIONS`.

## Output

`data/raw/amortized.csv`: `insertion_index, levels_updated, gas`

## Result

Over positions 0 to 4,095, the distribution matches `2^-k` exactly up to
`k = 12`, as it must by construction; the single thirteen-level insertion is
the one at position 4,095. The empirical content is the cost per level: mean
36,916 gas, median 36,836, 99th percentile 50,351 and maximum 83,641, growing
from 34,177 gas for one-level insertions to 83,641 for the thirteen-level one.

A gas limit sized by the mean would fail in one insertion out of four, and a
limit at the 99th percentile in one out of a hundred. Provisioning must follow
the `O(D)` worst case, even though the expected cost is constant.

This distribution is only observable because the purchase event no longer
carries the current root ([ADR-0003](../../docs/adr/0003-custo-do-compromisso.md)):
computing the root at every insertion forces all `D` levels to be read.
