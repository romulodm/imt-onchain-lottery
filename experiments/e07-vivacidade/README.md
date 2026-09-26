# E7: Permissionless closing, oracle timeout and refunds

**Paper:** Sections 4.4 and 5.4 · **Research question:** RQ1 (Proposition 5)

## Question

Because payout accepts only leaves with a valid proof against the root derived
by the contract, restricting who closes the round or claims the prize adds no
security, only a liveness point of failure. E7 exercises the liveness paths
introduced by [ADR-0002](../../docs/adr/0002-finalizacao-permissionless.md) and
the invariant that makes them safe: a purchase receives either the prize or a
refund, never both.

## Command

```bash
npm run exp:liveness      # hardhat run experiments/scripts/e07-liveness.js
```

A round with four buyers; the network clock is advanced to cross the deadline
and the three-hour oracle windows. All calls except the oracle answer are made
by an address unrelated to the operator.

## Output

`data/raw/liveness.csv`: `scenario, actor, buyers, gas, final_state`. In
invariant rows (`actor = invariante`), `gas` is 1 if the invariant held and 0
if it was violated.

## Result

| Scenario | Gas | Final state |
|---|---:|---|
| Closing after the deadline by a third party | 221,656 | Closed |
| Optional publication of the root by a third party | 97,322 | Closed |
| Prize claimed by a third party (paid to the leaf's address) | 145,271 | Completed |
| Oracle answer delivered after the window | 132,939 | Completed |
| Re-issue of the randomness request (each of two) | 164,667 | Closed |
| Transition to refunds after the last window | 30,686 | Refunding |
| Refund of one purchase with an inclusion proof | 128,435 | Refunding |

Invariant checks, all of which held:

- a second refund of the same leaf is rejected;
- the same leaf presented at position `i + 2^32`, which selects the same proof
  path, is rejected (`aliased_refund_blocked`);
- claiming the prize during `Refunding` is rejected;
- refunding after `Completed` is rejected;
- the transition to `Refunding` is rejected once the round has completed.

The contract does not distinguish who calls closing or claiming, so opening
them adds no execution cost. Since `Completed` and `Refunding` are absorbing
and no transition connects them, conservation of funds does not depend on the
order in which participants act; the contract tests also check that refunding
every purchase empties the contract balance exactly. The aliased-position case
was added after an audit of the artifact showed that, without the restriction
`leafIndex < imtLeafCount` in `_imtVerify`, the same purchase could be refunded
more than once.
