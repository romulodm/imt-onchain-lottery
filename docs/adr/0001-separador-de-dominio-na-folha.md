# ADR-0001: Domain identifier in the leaf encoding

- **Status:** accepted, applied on 2026-09-03
- **Paper:** Section 4.2 (Equation 1), Section 4.5 (assumptions H2 and H3), Section 6.3

## Context

Theorem 1 of the paper rests on three assumptions about the hash function and
the encoding:

- **H1:** `keccak256` is collision and preimage resistant.
- **H2:** the leaf encoding is injective: distinct tuples produce distinct byte
  strings before hashing.
- **H3:** valid leaves and the level-zero zero node cannot coincide except
  through a collision.

In the design published at CBlockchain 2026, the leaf was

```solidity
bytes32 leaf = keccak256(abi.encodePacked(startIndex, endIndex, msg.sender));
```

**H2 already held.** `startIndex` and `endIndex` are `uint256` (32 bytes each)
and the buyer is an `address` (20 bytes). All fields have fixed width, so
`abi.encodePacked` always yields a byte string of fixed length that decodes
unambiguously. Injectivity follows from the fixed width; a separator between
fields would be redundant.

**H3 follows from the preimage lengths.** The level-zero zero node is
`keccak256(bytes32(0))`, with a 32-byte preimage. A valid leaf has a longer,
fixed-length preimage, so the two can only coincide through a collision of
`keccak256` between preimages of different lengths, which H1 excludes.

**What was missing was a domain binding.** The leaf did not bind the network,
the contract or the round: two lotteries with the same sequence of purchases
produced identical leaves. Within a single lottery this is not exploitable,
since payout verifies against the root of the contract itself. It becomes a
real gap once the IMT core is reused across instances that share participants,
as in the airdrops, voting rolls and allow lists discussed in Section 6.3.

## Decision

The leaf includes an immutable domain identifier, set in the constructor of
`contracts/core/IncrementalMerkleTree.sol`:

```solidity
bytes32 public immutable domainId;

domainId = keccak256(abi.encodePacked(block.chainid, address(this), round_));

bytes32 leaf = keccak256(abi.encodePacked(domainId, startIndex, endIndex, account));
```

The leaf preimage is now 116 bytes (32 + 32 + 32 + 20). The same encoding is
used when the contract recomputes the leaf at payout and in every off-chain
reconstruction (`test/helpers/`, `subgraph/`).

## Consequences

- **Cost.** `domainId` is `immutable` and lives in the bytecode, not in
  storage. The increment per purchase is one 32-byte word in the hash
  preimage, on the order of tens of gas units, against a per-purchase overhead
  of 16,137 gas.
- **Security.** An inclusion proof valid in one network, contract or round is
  not accepted in another. This is what makes the reuse of the core in E10 and
  in Section 6.3 safe.
- **Formal argument.** H2 is justified by the fixed width of the fields, and H3
  by the distinct preimage lengths (116 and 32 bytes). Neither is an
  additional computational assumption beyond H1.

## Alternatives considered

1. **No domain identifier, scope restricted to the lottery.** Cheaper, but it
   would limit the contribution to a single application and leave the
   generalization of Section 6.3 unsupported.
2. **`address(this)` only.** Separates instances, and is sufficient while each
   round is a new contract, but ties the guarantee to a deployment pattern
   rather than to the protocol.
3. **`block.chainid`, `address(this)` and the round number.** Adopted. It also
   separates networks, which matters when the same lottery is deployed on
   several layer 2 networks.
