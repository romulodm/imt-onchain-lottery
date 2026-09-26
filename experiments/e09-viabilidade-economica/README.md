# E9: Economic feasibility threshold

**Paper:** Section 5.3, Figure 8 · **Research question:** RQ2

## Question

For an organization deciding on adoption, the relevant question is not how many
gas units the guarantee costs, but under which conditions it is worth adopting.
E9 relates the integrity overhead to the amount collected and derives the
minimum ticket price at which the guarantee stays below an explicit
acceptability threshold.

## Command

```bash
npm run exp:economics     # node experiments/scripts/e09-economics.js
```

Reads the measured overhead per purchase from `gas_buyers.csv` and the
deployment overhead from `deployment.csv`, so it runs after the case studies
and [E4](../e04-implantacao/).

| Parameter | Value | Variable |
|---|---|---|
| Purchases per round | 1,000 | `E9_BUYERS` |
| ETH price | US$ 3,000 (assumed, not quoted) | `E9_ETH_USD` |
| Gas price regimes | 0.001, 0.01, 0.1, 1, 10, 30 gwei | — |
| Ticket prices | US$ 0.01 to 100 | — |
| Acceptability threshold | 1% of the amount collected | — |

The threshold of 1% is deliberately conservative: it is of the order of the
acquiring fee of a card payment, a transaction cost organizations already
accept as routine. The regimes from 0.001 to 0.1 gwei correspond to the order
of magnitude practiced on layer 2 networks, and those from 1 to 30 gwei to
layer 1. The gas price is a parameter, not a measurement (see
[E1](../e01-camada2/)).

## Output

- `data/raw/economics.csv`: `gas_price_gwei, eth_usd, ticket_price_usd,
  buyers, overhead_usd, revenue_usd, overhead_ratio, deploy_amortized_usd`
- `data/raw/economics_threshold.csv`: `gas_price_gwei, min_ticket_price_usd`

## Result

The integrity cost of a round is 16,137 gas per purchase plus 1,419,662 gas of
deployment amortized over the round.

| Gas price | Minimum ticket price (1% threshold) |
|---:|---:|
| 30 gwei | US$ 158.01 |
| 10 gwei | US$ 52.67 |
| 1 gwei | US$ 5.27 |
| 0.1 gwei | US$ 0.53 |
| 0.01 gwei | US$ 0.05 |
| 0.001 gwei | US$ 0.005 |

On a congested layer 1, the mechanism only pays off in draws with expensive
tickets. Since the threshold is proportional to the gas price, feasibility is a
property of the execution environment in which the organization deploys the
artifact, not of the artifact itself.
