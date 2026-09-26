# E10: Instantiation of the IMT core in an airdrop

**Paper:** Section 6.3

## Question

The paper claims that the mechanism applies to any information system that
commits to a set of participants formed by recorded transactions. E10 tests
that claim in the form in which it is verifiable: reusing the IMT core,
unchanged, in a second domain and measuring what the adaptation costs.

## Command

```bash
npm run exp:airdrop       # hardhat run experiments/scripts/e10-airdrop.js
```

`contracts/experiments/AirdropIMT.sol` reuses the same `IncrementalMerkleTree`
implementation as the lottery and supplies only its own leaf scheme,
`H(id ‖ v_i ‖ a_i)`, with `v_i` the allocated amount and `a_i` the recipient,
and its own eligibility rule. The domain identifier `id`
([ADR-0001](../../docs/adr/0001-separador-de-dominio-na-folha.md)) prevents a
proof valid in one instance from being accepted in another. The run registers
64 allocations (`E10_RECIPIENTS`) and claims one with an inclusion proof.

## Output

`data/raw/airdrop.csv`: `operation, recipients, gas`

## Result

| Operation | Gas |
|---|---:|
| Deployment | 1,813,130 |
| Registration of one allocation (mean) | 49,754 |
| Registration (median) | 47,392 |
| Registration (99th percentile and maximum) | 95,994 |
| Claim with inclusion proof | 149,434 |

The root rebuilt off-chain matches the root derived on-chain. Adapting the
mechanism to a new domain required one leaf scheme and one eligibility rule,
and nothing else. The experiment does not support, and is not intended to
support, the use of the mechanism in domains whose verification requirement is
not membership in an incrementally committed set.
