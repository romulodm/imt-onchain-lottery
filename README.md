# Deterministic verification with an on-chain IMT in decentralized lotteries

Research artifact accompanying the paper **"Registry integrity without trusting
the operator: deterministic verification with an on-chain IMT in decentralized
lotteries"**, submitted to **iSys — Journal of Information Systems**, an
extended version of the paper presented at CBlockchain 2026.

The repository contains the smart contracts of the four compared
implementations, the benchmarks and experiment scripts that produce every
number in the paper, the event indexers used for off-chain reconstruction, and
the scripts that generate the figures. The state corresponding to the paper is
marked with the tag `isys-2026`.

---

## The problem in brief

Recording each participation individually on the EVM is economically
unfeasible at scale. The usual alternative is to compress the set of
participants into an off-chain Merkle tree and keep only its root on-chain,
which gives the operator the freedom to submit **any** root and reintroduces the
single point of trust that decentralization was meant to remove.

This contract keeps an on-chain *Incremental Merkle Tree* (IMT) that records a
cryptographic commitment at every purchase and derives the root `r_IMT` from
those insertions. Prize claims and refunds verify the inclusion proof directly
against `r_IMT`: no root is submitted by anyone. Omission, address
substitution, fabrication and reordering of purchases are no longer merely
*detectable after the fact*; they become **unrepresentable**, with no dispute
window, external monitoring or collateral deposit. `commitMerkleRoot` remains
available as an optional publication: it accepts only `r_IMT`, and no function
depends on it.

> **Naming.** The reference contract was called `LotteryFraudProof` in the
> CBlockchain 2026 paper. It was renamed `LotteryIMT` because the mechanism
> involves no fraud proof.

---

## The four compared implementations

| Contract | Strategy | On-chain state | Trust required at payout |
|---|---|---|---|
| `core/LotteryIMT.sol` | on-chain IMT (**this work**) | frontier of `D` nodes; zero nodes in the bytecode | none: the root is derived by the contract |
| `baselines/Lottery.sol` | off-chain Merkle (baseline architecture) | root only, `O(1)` | the operator may submit an invalid root |
| `baselines/LotteryArray.sol` | explicit `array` | one address per ticket, `O(T)` | none: explicit state |
| `baselines/LotteryIndexed.sol` | explicit `mapping` | one address per ticket, `O(T)` | none: explicit state |

`baselines/LotteryMerkle.sol` is a Merkle variant with one leaf per ticket,
used by the factory tests and not part of the comparisons in the paper.
`core/IncrementalMerkleTree.sol` is the reusable IMT core. `experiments/`
contains the isolated core harness (E3, E5, E6), the hash-chain accumulator
(E8) and the airdrop instantiation (E10). `mocks/` contains the simulated VRF
coordinator and a recipient that rejects ETH, used in the tests.

---

## Layout

```
contracts/
  core/         on-chain IMT core and the lottery built on it (D = 32)
  baselines/    the three comparison implementations
  experiments/  isolated IMT harness, hash-chain accumulator, airdrop
  factories/    factories used in the integration tests
  mocks/        simulated VRF coordinator and ETH-rejecting recipient
test/
  unit/         functional and security tests
  benchmarks/   layer 1 case studies that produce the paper's data
  helpers/      off-chain IMT construction and verifiers
experiments/    one directory per experiment: question, command, output, result
data/raw/       versioned raw CSV files
figures/        paper figures and the scripts that generate them
subgraph/       event indexers (basis of off-chain reconstruction)
docs/           reproducibility map and architecture decision records (ADR)
```

---

## Reproducing the results

```bash
git checkout isys-2026
npm ci
npm run compile
npm test              # functional tests, including the on-chain IMT lottery and the airdrop
npm run bench:all     # the two layer 1 case studies
npm run exp:optimizer # E2: re-runs case study 2 with runs 200, 1000, 10000 and 0
npm run exp:all       # E3 to E10
npm run figures       # regenerates the figures (English labels; FIG_LANG=pt for Portuguese)
```

No key, account or access to a public network is needed to reproduce the
results: everything runs on the local `hardhat` network. The `.env` file is only
needed to deploy on public networks and verify the source code on a block
explorer. The experiment on layer 2 networks (E1) was not executed.

`@chainlink/contracts` is pinned to 1.4.0: version 1.5.0 imports
`@openzeppelin/contracts@4.9.6` with the version in the import path, which
Hardhat 2 does not resolve (error HH411).

The complete **paper section → command → output file** map is in
[`docs/reproducibility.md`](docs/reproducibility.md).

### Compiler optimizer

The main results use the optimizer **disabled**, to isolate the structural
behavior of each implementation. The `OPTIMIZER_RUNS` variable controls this
setting in any command. `npm run exp:optimizer` sweeps four configurations,
writes `data/raw/optimizer.csv` and ends at `runs = 0`, leaving
`gas_buyers.csv` and the compiled artifacts in the reference state.

---

## Reference environment

| Item | Version |
|---|---|
| Hardhat | 2.29.1 |
| Solidity | 0.8.28 |
| Node.js | ≥ 20 (measurements with 22) |
| Hardware | AMD Ryzen 5 5500, 16 GB RAM |
| OS | Ubuntu 22.04 |

Gas costs are deterministic on the EVM and do not depend on the hardware; the
hardware only affects execution and off-chain reconstruction times.

---

## Security

- **Never** commit the `.env` file. It is listed in `.gitignore`; use
  `.env.example` as a template.
- Use only disposable private keys, from accounts holding no real funds, and
  only on test networks.
- The contracts in this repository are **research artifacts**. They have not
  undergone a security audit and must not be deployed on mainnet.

---

## License and citation

Code under [MIT](LICENSE). Data and figures under CC BY 4.0.
To cite, see [`CITATION.cff`](CITATION.cff).
