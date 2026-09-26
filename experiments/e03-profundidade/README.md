# E3: Sensitivity to tree depth

**Paper:** Section 5.2, Figure 6

## Question

The depth `D` fixes both the capacity of the registry (`2^D` leaves) and the
length of every inclusion proof (`D` sibling hashes). E3 measures which costs
depend on `D` and derives a sizing guideline.

## Command

```bash
npm run exp:depth         # hardhat run experiments/scripts/e03-depth.js
```

Measured on the isolated IMT core (`contracts/experiments/IMTHarness.sol`),
without the lottery logic, for `D ∈ {16, 20, 24, 28, 32}`: deployment, 64
insertions (mean, median, 99th percentile, maximum) and verification of one
inclusion proof.

## Output

`data/raw/depth.csv`: `depth, operation, gas, proof_length, bytecode_bytes`,
with `operation ∈ {deploy, insert_mean, insert_median, insert_p99, insert_max,
verify}`.

## Result

With the zero nodes stored in the bytecode, deployment (1,162,580 gas) and the
mean insertion cost (38,953 gas) are independent of `D`. Only proof
verification scales with depth, from 59,307 gas at `D = 16` to 87,352 at
`D = 32`. `D` can therefore be sized with ample headroom for the expected
number of purchases without burdening buyers; each additional level is paid by
whoever claims the prize or a refund. Undersizing caps the round; oversizing
shifts cost to the claimant.
