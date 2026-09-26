"""
gas_plot.py
───────────
Gera Figura 2 (gas × bilhetes) e Figura 3 (gas × compradores).

Uso:
    python gas_plot.py                     # lê gas_comparison.csv e gas_buyers.csv
    python gas_plot.py gas_comparison.csv  # só Figura 2
"""

import sys
import os
import pandas as pd
import matplotlib.pyplot as plt
import matplotlib as mpl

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

CONTRACT_META = {
    "Lottery": {
        "label":  "Lottery (Merkle Tree)",
        "color":  "#1f77b4",
        "marker": "o",  "ms": 5,
        "ls":     "-",  "lw": 1.5,
        "zorder": 3,
    },
    "LotteryIMT": {
        "label":  "LotteryIMT (IMT)",
        "color":  "#e377c2",
        "marker": "s",  "ms": 5,
        "ls":     "-",  "lw": 1.5,
        "zorder": 4,
    },
    "LotteryArray": {
        "label":  "LotteryArray (array)",
        "color":  "#ff7f0e",
        "marker": None, "ms": 0,
        "ls":     "-",  "lw": 2.8,   # sólida grossa, sem marcador
        "zorder": 2,
    },
    "LotteryIndexed": {
        "label":  "LotteryIndexed (mapping)",
        "color":  "#8c564b",
        "marker": "v",  "ms": 6,     # triângulo invertido
        "ls":     "--", "lw": 1.5,   # tracejado por cima
        "zorder": 5,
    },
}

ORDER = ["Lottery", "LotteryIMT", "LotteryArray", "LotteryIndexed"]


def _plot_series(ax, x_col, df, name):
    m = CONTRACT_META[name]
    sub = df[df["contract"] == name].sort_values(x_col)
    if sub.empty:
        return
    ax.plot(sub[x_col], sub["total"],
            marker=m["marker"], markersize=m["ms"],
            linewidth=m["lw"], label=m["label"],
            color=m["color"], linestyle=m["ls"],
            zorder=m["zorder"],
            markerfacecolor="white", markeredgewidth=1.2)


def _style_ax(ax, xlabel, legend_loc):
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.minorticks_off()
    ax.set_xlabel(xlabel, labelpad=5)
    ax.set_ylabel("Gás total consumido", labelpad=5)
    ax.grid(True, which="major", alpha=0.5)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.legend(frameon=True, framealpha=0.95, loc=legend_loc,
              handlelength=2.5, labelspacing=0.4, borderpad=0.5)


# ── Figura 2 ──────────────────────────────────────────────────────────────────
tickets_csv = sys.argv[1] if len(sys.argv) > 1 else "gas_comparison.csv"
if os.path.exists(tickets_csv):
    df1 = pd.read_csv(tickets_csv)
    fig, ax = plt.subplots(figsize=(6, 4.2))
    for name in ORDER:
        _plot_series(ax, "tickets", df1, name)
    _style_ax(ax, "Número de bilhetes (escala log)", "upper right")
    ax.set_title("Consumo de gás total", pad=6)
    fig.tight_layout()
    fig.savefig("benchmark.pdf", bbox_inches="tight", dpi=300)
    fig.savefig("benchmark.png", bbox_inches="tight", dpi=150)
    plt.close(fig)
    print("✅  benchmark.pdf / benchmark.png")
else:
    print(f"⚠️  {tickets_csv} não encontrado — Figura 2 ignorada.")

# ── Figura 3 ──────────────────────────────────────────────────────────────────
buyers_csv = "gas_buyers.csv"
if os.path.exists(buyers_csv):
    df2 = pd.read_csv(buyers_csv)
    fig, ax = plt.subplots(figsize=(6, 4.2))
    for name in ORDER:
        _plot_series(ax, "buyers", df2, name)

    ax.axvline(x=177, color="gray", ls=":", lw=0.9, alpha=0.7)
    ax.text(177 * 1.12, 5e5,
            r"$N_{\mathrm{compras}}\approx177$",
            fontsize=8, color="gray", va="bottom")

    _style_ax(ax, "Número de compradores (escala log)", "upper left")
    ax.set_title("Custo vs. número de compradores\n(total fixo = 1,000 bilhetes)", pad=6)
    fig.tight_layout()
    fig.savefig("buyers_experiment.pdf", bbox_inches="tight", dpi=300)
    fig.savefig("buyers_experiment.png", bbox_inches="tight", dpi=150)
    plt.close(fig)
    print("✅  buyers_experiment.pdf / buyers_experiment.png")
else:
    print(f"⚠️  {buyers_csv} não encontrado — Figura 3 ignorada.")