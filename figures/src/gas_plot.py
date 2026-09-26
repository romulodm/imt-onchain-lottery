"""
gas_plot.py
───────────
Reads gas_comparison.csv and produces benchmark.png with two panels:
  Left  → total gas consumed  (log–log)
  Right → total execution time (log–log)

Usage:
    python gas_plot.py [path/to/gas_comparison.csv]
"""

import sys
import pandas as pd
import matplotlib.pyplot as plt
import matplotlib as mpl
import numpy as np

# ── Style ─────────────────────────────────────────────────────────────────────
mpl.rcParams.update({
    "font.family":      "serif",
    "font.size":        10,
    "axes.titlesize":   11,
    "axes.labelsize":   10,
    "legend.fontsize":  9,
    "xtick.labelsize":  9,
    "ytick.labelsize":  9,
    "axes.edgecolor":   "#333333",
    "axes.linewidth":   0.9,
    "grid.color":       "#dddddd",
    "grid.linestyle":   "--",
    "grid.linewidth":   0.5,
    "figure.dpi":       150,
})

# ── Config ────────────────────────────────────────────────────────────────────
CSV_PATH = sys.argv[1] if len(sys.argv) > 1 else "gas_comparison.csv"

CONTRACT_META = {
    "Lottery": {
        "label":   "Lottery (Merkle Tree)",
        "color":   "#1f77b4",
        "marker":  "o",
        "ls":      "-",
        "zorder":  4,
    },
    "LotteryIMT": {
        "label":   "LotteryIMT (IMT)",
        "color":   "#e377c2",
        "marker":  "s",
        "ls":      "-",
        "zorder":  5,
    },
    "LotteryArray": {
        "label":   "LotteryArray (array)",
        "color":   "#ff7f0e",
        "marker":  "^",
        "ls":      "--",
        "zorder":  3,
    },
    "LotteryIndexed": {
        "label":   "LotteryIndexed (mapping)",
        "color":   "#2ca02c",
        "marker":  "D",
        "ls":      ":",
        "zorder":  2,
    },
}

# ── Load ──────────────────────────────────────────────────────────────────────
df = pd.read_csv(CSV_PATH)
df["tickets"]    = pd.to_numeric(df["tickets"],    errors="coerce")
df["total"]      = pd.to_numeric(df["total"],      errors="coerce")
df["durationMs"] = pd.to_numeric(df["durationMs"], errors="coerce")

present = [c for c in CONTRACT_META if c in df["contract"].unique()]

# ── Plot ──────────────────────────────────────────────────────────────────────
fig, axes = plt.subplots(1, 2, figsize=(11, 4.2))
fig.suptitle("Benchmark: Lottery Implementations — Gas & Execution Time",
             fontsize=12, fontweight="bold", y=1.01)

def annotate_cap(ax, x_cap, label="cap: 5k"):
    """Vertical dashed line showing where heavy contracts were stopped."""
    ax.axvline(x=x_cap, color="#999999", linestyle="--", linewidth=0.8, alpha=0.7)
    ax.text(x_cap * 1.08, ax.get_ylim()[0] * 2, label,
            color="#888888", fontsize=7, va="bottom")

def style_ax(ax, title, ylabel):
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.minorticks_off()
    ax.set_title(title, pad=6)
    ax.set_xlabel("Número de bilhetes (escala log)", labelpad=5)
    ax.set_ylabel(ylabel, labelpad=5)
    ax.grid(True, which="major", alpha=0.5)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)

# ── Left: gas ─────────────────────────────────────────────────────────────────
ax = axes[0]
for c in present:
    m    = CONTRACT_META[c]
    sub  = df[df["contract"] == c].sort_values("tickets")
    ax.plot(sub["tickets"], sub["total"],
            marker=m["marker"], markersize=5, linewidth=1.5,
            label=m["label"], color=m["color"],
            linestyle=m["ls"], zorder=m["zorder"])

style_ax(ax, "Consumo de gás total", "Gás total consumido")
ax.legend(frameon=False, loc="upper left", handlelength=2)

# ── Right: time ───────────────────────────────────────────────────────────────
ax = axes[1]
for c in present:
    m    = CONTRACT_META[c]
    sub  = df[df["contract"] == c].sort_values("tickets")
    ax.plot(sub["tickets"], sub["durationMs"],
            marker=m["marker"], markersize=5, linewidth=1.5,
            label=m["label"], color=m["color"],
            linestyle=m["ls"], zorder=m["zorder"])

style_ax(ax, "Tempo de execução total", "Tempo total (ms)")
ax.legend(frameon=False, loc="upper left", handlelength=2)

# ── Save ──────────────────────────────────────────────────────────────────────
fig.tight_layout()
OUT = "benchmark.png"
fig.savefig(OUT, format="png", bbox_inches="tight", dpi=150)
print(f"✅  Saved → {OUT}")
plt.show()