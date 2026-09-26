# ADR-0002: Permissionless closing and oracle timeout

- **Status:** accepted, applied on 2026-09-03; revised on 2026-09-18
- **Paper:** Sections 4.4, 4.5 (Proposition 5) and 5.4 ([E7](../../experiments/e07-vivacidade/))

## Context

In the design published at CBlockchain 2026, closing the round and committing
the root were restricted to the operator. Since an invalid root was rejected
deterministically by the check against the root derived by the IMT, the
restriction added no security, only a liveness point of failure: if the
operator stopped acting, the round stalled with the funds inside the contract.

There was also no treatment of oracle failure. If the randomness request was
never answered, `fulfillRandomWords` never executed and the contract remained
in `Closed` indefinitely.

## Decision

1. **Closing.** In a round deployed with a deadline, nobody, including the
   operator, can close before it, and any address can close after it. In a
   round deployed without a deadline (`deadline == 0`), only the operator
   closes, at any time; the liveness guarantee applies to rounds with a
   deadline.
2. **Claiming.** Any address can claim the prize; it is always paid to the
   address contained in the winning leaf, never to the caller.
3. **Oracle timeout.** `retryRandomness`, open to any address, re-issues the
   request after three hours without an answer, at most twice (three requests
   in total). An answer to a superseded request is ignored.
4. **Refunds.** Once the three requests have been made and the last window has
   elapsed, `enableRefunds`, also open, moves the round to `Refunding`, where
   each purchase can be refunded upon the same inclusion proof used by
   `claimPrize`.
5. **Mutual exclusion.** `Completed` and `Refunding` are disjoint and
   absorbing, and each payment path checks the state before transferring
   value. A purchase receives either the prize or a refund, never both.
6. **Refused payments.** A payment the recipient refuses is credited for later
   withdrawal instead of reverting, so a hostile winner or operator cannot lock
   the funds of the round.

## Revisions after the audit of 2026-09-18

An audit comparing the code with the paper produced three changes:

- The closing rule in item 1 is stricter than the original proposal, which
  kept the operator able to close before the deadline.
- **Aliased positions.** Only the `D` least significant bits of the leaf
  position select the proof path, so a leaf at position `i` could also be
  proved at `i + 2^D` and refunded twice. `_imtVerify` now requires
  `leafIndex < imtLeafCount`, which makes the accepted position of each leaf
  unique. E7 includes the corresponding scenario (`aliased_refund_blocked`).
- **Refused payments** (item 6) were not foreseen initially: a recipient that
  rejects ETH made `claimPrize` revert and stalled the round.

The original proposal to open root submission to any address was superseded by
[ADR-0003](0003-custo-do-compromisso.md), which removed root submission from
the payout path altogether.

## Consequences

- The stalling rows of Table 2 move from accepted risk to removed (operator
  omission, hostile recipient) or mitigated (oracle failure).
- A decision right previously concentrated in the operator becomes exercisable
  by any stakeholder. This is safe only because verification is deterministic:
  with a freely submitted root, opening finalization would let any party commit
  an arbitrary registry.
- The additional states and paths increase deployment cost, as measured in
  [E4](../../experiments/e04-implantacao/).
