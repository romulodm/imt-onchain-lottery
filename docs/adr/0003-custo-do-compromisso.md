# ADR-0003: Where the overhead actually was

- **Status:** accepted and applied on 2026-09-03
- **Paper:** Sections 4.3 and 5.2
- **Evidence:** `experiments/scripts/`, `data/raw/gas_buyers.csv`, `data/raw/amortized.csv`

## Context

In the design published at CBlockchain 2026, the least-squares regression over
`gas_buyers.csv` gave an overhead of 102,114 gas per purchase for the on-chain
IMT. That figure was taken as the cost of the mechanism. Profiling showed that
most of it came from three avoidable implementation choices.

### 1. The root was emitted at every insertion

```solidity
emit IMTLeafInserted(leaf, leafIndex, _imtRoot());
```

Computing the root reads all `D` levels, and after an insertion almost all of
those slots are cold: about 30 × 2,100 ≈ 63,000 gas per purchase, only to place
the current root inside a log. It also nullified the property that motivates
the structure. The IMT is chosen for its amortized `O(1)` insertion, in which
an insertion updates `k` levels with probability `2^-k`; recomputing the root
right afterwards forced an unconditional `O(D)` walk.

Off-chain reconstruction needs the leaves in order, not the current root. The
event now carries only the leaf and its position, and `imtRoot()` remains
available as a free query.

### 2. The zero nodes were kept in storage

The zero nodes are deterministic constants: `z[0] = keccak256(bytes32(0))` and
`z[i] = keccak256(z[i-1] ‖ z[i-1])`. Storing them cost 32 `SSTORE`s in the
constructor and a cold `SLOAD` per level at every root derivation. They are now
a constant `bytes` table in the bytecode (`_ZERO_TABLE` in
`contracts/core/IncrementalMerkleTree.sol`), copied to memory once per call.

### 3. The committed root was never read

Inclusion proofs were already verified against the root derived by the IMT;
the stored `merkleRoot` was never used to verify anything, and `claimPrize`
only required that someone had published it. The commit step cost 160,756 gas
per round and added a liveness point of failure. Since insertion stops at the
`Open → Closed` transition, the root is already frozen before any submission.

## Decision

1. The purchase event no longer carries the root.
2. The zero nodes live in the bytecode.
3. Root publication (`commitMerkleRoot`) is kept only as an optional,
   permissionless step that accepts only the derived root itself and is read by
   no function. It lets a third party record, in one event, that the root it
   rebuilt matches the contract's (Corollary 4). It is not on the payout path.

## Measured effect

| | CBlockchain 2026 design | Current design |
|---|---:|---:|
| Overhead per purchase | 102,114 | 16,137 |
| `claimPrize` (two buyers) | 188,417 | 125,669 |
| Zero nodes at deployment | 32 `SSTORE`s | none (bytecode constant) |
| Extrapolated crossover vs. mapping | ~263 purchases | ~2,579 purchases |
| Extrapolated crossover vs. array | ~274 purchases | ~4,973 purchases |

With these changes, IMT insertion costs 2.6% more than a hash-chain
accumulator over 4,096 insertions ([E8](../../experiments/e08-acumuladores/)),
while keeping an `O(D)` inclusion proof instead of an `O(N)` replay. The
crossover values are extrapolations of the least-squares lines outside the
measured domain (1 to 1,000 purchases); within that domain the on-chain IMT is
cheaper than both explicit variants at every point.

None of the guarantees of Theorem 1 depends on these changes.

## Consequences

- The mechanism changes from deterministic verification *at commit time* to
  deterministic verification *by construction*: an incorrect commitment becomes
  unrepresentable rather than rejected.
- A transaction of 97,310 to 107,817 gas per round, depending on the registry
  size, and a liveness point of failure leave the critical path.
- The empirical distribution of updated levels per insertion becomes
  observable ([E5](../../experiments/e05-custo-amortizado/)).
- The proposal of [ADR-0002](0002-finalizacao-permissionless.md) to open root
  submission to any address loses its object: the step is removed from the
  payout path rather than opened.
