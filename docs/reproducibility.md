# Reproducibility

This document maps each result reported in *Registry integrity without trusting
the operator: deterministic verification with an on-chain IMT in decentralized
lotteries* (iSys — Journal of Information Systems) to the command that produces
it and the file it writes. Section, figure and table numbers refer to that
paper. The state of the repository that produced the published numbers is
marked with the tag `isys-2026`.

## Environment

The reported results were obtained with Hardhat 2.29.1, Solidity 0.8.28 and
Node.js 22, on an AMD Ryzen 5 5500 with 16 GB of RAM running Ubuntu 22.04.

```bash
git checkout isys-2026
npm ci
npm run compile
npm test          # 117 automated tests
```

Every layer 1 result runs on the local `hardhat` network. No `.env` file,
private key or access to a public network is required.

Gas costs are deterministic on the EVM: the same compiler version and optimizer
configuration produce exactly the same values on any machine, so each gas data
point is a single execution. Hardware only affects the off-chain reconstruction
times of E6, which are reported as the median of five repetitions in separate
processes.

Unless stated otherwise, contracts are compiled with the optimizer **disabled**,
which isolates the structural behavior of each implementation. E2 repeats the
second case study with the optimizer enabled.

## Result → command → output

| Paper | Result | Experiment | Command | Output |
|---|---|---|---|---|
| §5.2, Fig. 4 | Gas per round vs. number of tickets (two buyers) | case study 1 | `npm run bench:tickets` | `data/raw/gas_comparison.csv` |
| §5.2, Fig. 5 | Gas per round vs. number of purchases (1,000 tickets) | case study 2 | `npm run bench:buyers` | `data/raw/gas_buyers.csv` |
| §5.2 | Effect of the compiler optimizer | [E2](../experiments/e02-otimizador/) | `npm run exp:optimizer` | `data/raw/optimizer.csv` |
| §5.2, Fig. 6 | Sensitivity to tree depth `D` | [E3](../experiments/e03-profundidade/) | `npm run exp:depth` | `data/raw/depth.csv` |
| §5.2, Table 3 | Deployment cost and bytecode size | [E4](../experiments/e04-implantacao/) | `npm run exp:deploy` | `data/raw/deployment.csv` |
| §5.2, Fig. 7 | Empirical amortized insertion cost | [E5](../experiments/e05-custo-amortizado/) | `npm run exp:amortized` | `data/raw/amortized.csv` |
| §5.2 | Comparison with a hash-chain accumulator | [E8](../experiments/e08-acumuladores/) | `npm run exp:accumulators` | `data/raw/accumulators.csv` |
| §5.3, Fig. 8 | Economic feasibility threshold by gas price regime | [E9](../experiments/e09-viabilidade-economica/) | `npm run exp:economics` | `data/raw/economics.csv`, `data/raw/economics_threshold.csv` |
| §5.3 | Measurement on public layer 2 networks | [E1](../experiments/e01-camada2/) | not executed | — |
| §5.4 | Permissionless closing, oracle timeout, refunds, mutual exclusion | [E7](../experiments/e07-vivacidade/) | `npm run exp:liveness` | `data/raw/liveness.csv` |
| §5.5, Fig. 9 | Cost of exercising verification (reconstruction and event retrieval) | [E6](../experiments/e06-custo-auditoria/) | `npm run exp:audit` | `data/raw/audit.csv`, `data/raw/audit_retrieval.csv` |
| §6.3 | Instantiation of the IMT core in an airdrop contract | [E10](../experiments/e10-airdrop/) | `npm run exp:airdrop` | `data/raw/airdrop.csv` |
| Figs. 4–9 | Plots | — | `npm run figures` | `figures/*.pdf`, `figures/*.png` |

The numbers quoted in the text of Section 5.2 (overhead of 16,137 gas units per
purchase, round totals, cost decomposition, crossover extrapolation) are read
from `gas_buyers.csv` and `gas_comparison.csv`; the per-purchase cost is the
least-squares slope of the purchase cost over the number of purchases.

## Execution order

```bash
npm run bench:all     # case studies 1 and 2
npm run exp:optimizer # E2; ends by restoring the optimizer-disabled build
npm run exp:all       # E3–E8, E10, then E9
npm run figures       # reads every CSV in data/raw/
```

E9 reads `gas_buyers.csv` and `deployment.csv`, so it runs after the case
studies and E4. `npm run figures` generates the figures with English labels by
default; `FIG_LANG=pt` writes a Portuguese version to `figures/pt/`.

## Language of the data files

Some categorical values inside the CSV files are in Portuguese. The equivalents
are:

| Value | Meaning |
|---|---|
| `este trabalho` | this work (on-chain IMT) |
| `cadeia de hash` | hash-chain accumulator |
| `medido` / `medido (no Hardhat local)` | measured / measured on the local Hardhat node |
| `projetado` | projected from the measured cost per event |
| `publicado` | value reported in a third-party source |
| `otimizador desligado` | optimizer disabled |
| `nivel` | level-by-level verifier, `O(n)` memory |
| `servidor`, `cliente_leve`, `navegador` | server, light client and browser provider profiles |
| `terceiro` | an address unrelated to the operator |
| `oraculo` | the randomness oracle |
| `invariante` | invariant check (`gas` = 1 if it held, 0 otherwise) |

## Design decisions

The three architecture decision records in [`adr/`](adr/) document the changes
between the design published at CBlockchain 2026 and the one evaluated in the
paper:

- [ADR-0001](adr/0001-separador-de-dominio-na-folha.md): domain identifier in
  the leaf encoding (Section 4.2, assumptions H2 and H3).
- [ADR-0002](adr/0002-finalizacao-permissionless.md): permissionless closing,
  oracle timeout and refunds (Sections 4.4 and 5.4).
- [ADR-0003](adr/0003-custo-do-compromisso.md): removal of the root from the
  purchase event, zero nodes in the bytecode, and the root submission step
  taken off the payout path (Sections 4.3 and 5.2).
