# E6: Cost of exercising verification

**Paper:** Section 5.5, Figure 9 · **Research question:** RQ3

## Question

Deterministic verification makes auditing the registry cryptographically
possible, but exercising it requires retrieving the public purchase events and
rebuilding the tree. If that effort exceeds what a typical participant can
bear, the guarantee remains formal and the operator is, in practice, again the
only party able to verify its own registry. E6 measures that effort. Its result
feeds the "Status" column of the trust redistribution table (Section 6.1) and
the fourth design principle (Section 6.4).

## Command

```bash
npm run exp:audit         # hardhat run experiments/scripts/e06-audit.js
```

| Variable | Default | Meaning |
|---|---|---|
| `E6_SIZES` | `1000,10000,100000,1000000` | registry sizes for reconstruction |
| `E6_REPS` | `5` | repetitions per point, each in a separate process |
| `E6_ONCHAIN` | `1024` | leaves produced on-chain for event retrieval |
| `E6_EVENTS_PER_BLOCK` | `1` | event density used in the projection |

The level-by-level verifier may exceed Node's default heap at `10^6` leaves; in
that case, run with `NODE_OPTIONS=--max-old-space-size=4096`.

## What is measured and what is projected

**Root reconstruction (measured)** from `10^3` to `10^6` leaves, with two
verifier implementations in `test/helpers/imt-core.js`:

- level by level (`nivel` in the CSV): materializes every leaf and every level
  of the tree, `O(n)` memory;
- incremental: consumes the leaves in insertion order and keeps only the
  frontier of `D` nodes, `O(D)` memory.

Each point runs in separate processes (`e06-reconstruct-worker.js`) with two
passes: one records peak live memory (`heapUsed + external + arrayBuffers`,
with forced garbage collection before each sample) and the other records wall
time without forced collection. Median, minimum and maximum are reported. Both
implementations must produce the same root, and the contract accepts the
inclusion proof produced by the incremental one.

**Event retrieval (measured on a local node, projected beyond it).** A registry
of 1,024 leaves is produced on the local Hardhat node; its events are retrieved
with three provider page sizes (100,000, 2,000 and 500 blocks, labelled
`servidor`, `cliente_leve` and `navegador`), and the audit is completed, that
is, the root rebuilt from the logs equals `imtRoot()`. For larger registries,
bytes and time are projected from the measured cost per event, and the number
of calls from the event density per block. No public provider was measured.

## Output

- `data/raw/audit.csv`: `algorithm, leaves, reps, peak_mb_median,
  peak_mb_min, peak_mb_max, wall_s_median, wall_s_min, wall_s_max`
- `data/raw/audit_retrieval.csv`: `profile, page_blocks, leaves,
  events_per_block, rpc_calls, bytes_transferred, wall_s, measurement`

## Result

| Leaves | Level by level: peak memory | Incremental: peak memory | Level by level: time | Incremental: time |
|---:|---:|---:|---:|---:|
| `10^3` | 0.6 MB | 0.2 MB | 0.03 s | 0.02 s |
| `10^4` | 4.7 MB | 0.5 MB | 0.12 s | 0.12 s |
| `10^5` | 37.3 MB | 0.8 MB | 1.0 s | 0.9 s |
| `10^6` | 370.9 MB | 0.8 MB | 14.4 s | 11.2 s |

1. **No archive node is required.** Reconstruction consumes only event logs,
   which a full node retains, and not historical state. This follows from the
   design and is confirmed by the completed audit on the local node.
2. **Memory does not limit auditing.** The incremental verifier rebuilds the
   root of `10^6` leaves with less than 1 MB of live memory. Memory
   consumption is a property of the verifier implementation, not of the
   mechanism.
3. **Event retrieval is the cost that grows with the registry.** 1,024 events
   occupy 0.52 MB of JSON response and are retrieved in one to three calls. The
   projection to `10^6` leaves amounts to about 500 MB and between 10 and 2,000
   calls, depending on the page size.

## Limitations

Retrieval was measured on a local node, without network latency, rate limits
or limits on results per call. On public providers these factors, together
with event density per block and log retention policies, may dominate the
cost. The retrieval figures are therefore a lower bound on the verification
effort, not an estimate of the typical effort.
