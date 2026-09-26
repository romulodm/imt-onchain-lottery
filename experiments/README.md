# Experiments

Each directory documents one experiment of the evaluation: what it measures,
the command that runs it, the output file, and the section of the paper that
reports it. The scripts are in [`scripts/`](scripts/); the raw outputs are in
[`../data/raw/`](../data/raw/). The complete mapping from paper results to
commands is in [`../docs/reproducibility.md`](../docs/reproducibility.md).

| ID | Experiment | Paper | Research question | Output |
|---|---|---|---|---|
| — | Gas per round vs. tickets and vs. purchases (layer 1 case studies) | §5.2, Figs. 4–5 | RQ2 | `gas_comparison.csv`, `gas_buyers.csv` |
| [E1](e01-camada2/) | Measurement on public layer 2 networks | §5.3 | RQ2 | not executed |
| [E2](e02-otimizador/) | Effect of the compiler optimizer | §5.2 | RQ2 | `optimizer.csv` |
| [E3](e03-profundidade/) | Sensitivity to tree depth `D` | §5.2, Fig. 6 | RQ2 | `depth.csv` |
| [E4](e04-implantacao/) | Deployment cost | §5.2, Table 3 | RQ2 | `deployment.csv` |
| [E5](e05-custo-amortizado/) | Empirical amortized insertion cost | §5.2, Fig. 7 | RQ2 | `amortized.csv` |
| [E6](e06-custo-auditoria/) | Cost of exercising verification | §5.5, Fig. 9 | RQ3 | `audit.csv`, `audit_retrieval.csv` |
| [E7](e07-vivacidade/) | Permissionless closing, oracle timeout and refunds | §5.4 | RQ1 | `liveness.csv` |
| [E8](e08-acumuladores/) | Comparison with a hash-chain accumulator | §5.2 | RQ2 | `accumulators.csv` |
| [E9](e09-viabilidade-economica/) | Economic feasibility threshold | §5.3, Fig. 8 | RQ2 | `economics.csv`, `economics_threshold.csv` |
| [E10](e10-airdrop/) | Instantiation of the IMT core in an airdrop | §6.3 | generality | `airdrop.csv` |

## Common setup

All experiments run on the local Hardhat network, with Solidity 0.8.28 and the
optimizer disabled unless stated otherwise. Gas values are deterministic on the
EVM, so each point is a single execution. The contracts measured are those in
`contracts/core/` (the on-chain IMT lottery, `LotteryIMT`), `contracts/baselines/`
(the off-chain Merkle baseline and the explicit array and mapping variants) and
`contracts/experiments/` (the isolated IMT core, `IMTHarness`, and the airdrop
instantiation, `AirdropIMT`).

## Scope

E1 was not executed: it requires deployments on public test networks with a
funded randomness subscription. Consequently, Section 5.3 treats the gas price
as a parameter and reports the feasibility threshold by price regime, covering
the interval between layer 1 and layer 2 without attributing measured values to
named networks. E9 is therefore a sensitivity analysis over measured gas
figures; the gas price is the only non-measured input.

The design changes that preceded these measurements are recorded in
[`../docs/adr/`](../docs/adr/). All results in this directory were produced
after the three decisions were applied.
