# E1: Measurement on public layer 2 networks

**Paper:** Section 5.3 · **Status:** not executed

## Purpose

Measure the cost of purchasing and of the full round cycle on layer 2 networks,
separating the execution gas charged on layer 2 from the data component
published on layer 1, and express both in US dollars.

## Protocol

1. Deploy the four variants (off-chain Merkle baseline, on-chain IMT, explicit
   array, indexed mapping) on Arbitrum Sepolia, Optimism Sepolia and Base
   Sepolia.
2. Run the 1,000-ticket scenario with 2, 10, 100 and 1,000 buyers.
3. Record, per operation: layer 2 execution gas, bytes of calldata or blob data
   published on layer 1, and the total fee charged in wei.
4. Convert to US dollars with the ETH and gas prices observed on the collection
   date, recorded in every row.

## Output format

`data/raw/layer2.csv`: `network, contract, operation, buyers, gas_l2,
l1_data_bytes, wei_total, eth_usd, gas_price_gwei, collected_at`

## Why it is not in the paper

The experiment requires public deployments with a funded VRF subscription on
each network. Without it, the paper does not attribute costs to named networks:
Section 5.3 sweeps the gas price from 0.001 to 30 gwei ([E9](../e09-viabilidade-economica/)),
which covers the range between layer 2 and layer 1 using the gas figures
measured on layer 1. Test-network prices do not reflect production prices, so
even when E1 is run, its data characterize the shape of the cost curves rather
than their absolute level.
