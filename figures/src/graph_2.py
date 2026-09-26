import pandas as pd
import matplotlib.pyplot as plt
import matplotlib as mpl

# Configurações globais para estilo acadêmico
mpl.rcParams.update({
    "font.family": "serif",
    "font.size": 10,
    "axes.titlesize": 10,
    "axes.labelsize": 9,
    "legend.fontsize": 8,
    "xtick.labelsize": 8,
    "ytick.labelsize": 8,
    "axes.edgecolor": "black",
    "axes.linewidth": 0.8,
    "grid.color": "#cccccc",
    "grid.linestyle": "--",
    "grid.linewidth": 0.4
})

# Lê o CSV
df = pd.read_csv("gas_comparison.csv")
df["tickets"] = pd.to_numeric(df["tickets"], errors="coerce")
df["total"] = pd.to_numeric(df["total"], errors="coerce")
df["durationMs"] = pd.to_numeric(df["durationMs"], errors="coerce")

contracts = df["contract"].unique()

# Paleta discreta
colors = ["#1f77b4", "#ff7f0e", "#2ca02c"]

# ===============================================================
#   FIGURA ÚNICA COM DOIS GRÁFICOS LADO A LADO
# ===============================================================
fig, axes = plt.subplots(1, 2, figsize=(9.5, 3.3))  # largura dobrada

# ---------------------------------------------------------------
# GRÁFICO 1 — Consumo de gás
# ---------------------------------------------------------------
ax = axes[0]

for contract, color in zip(contracts, colors):
    subset = df[df["contract"] == contract]
    ax.plot(
        subset["tickets"],
        subset["total"],
        marker="o", markersize=4, linewidth=1.2,
        label=contract, color=color
    )

ax.set_xscale("log")
ax.set_yscale("log")
ax.minorticks_off()

ax.set_title("Consumo de gás")
ax.set_xlabel("Número de bilhetes (log)")
ax.set_ylabel("Gás total consumido")

ax.grid(True, which="major", linestyle="--", linewidth=0.4, alpha=0.6)
ax.legend(frameon=False, loc="upper left")

# ---------------------------------------------------------------
# GRÁFICO 2 — Tempo de execução
# ---------------------------------------------------------------
ax = axes[1]

for contract, color in zip(contracts, colors):
    subset = df[df["contract"] == contract]
    ax.plot(
        subset["tickets"],
        subset["durationMs"],
        marker="o", markersize=4, linewidth=1.2,
        label=contract, color=color
    )

ax.set_xscale("log")
ax.set_yscale("log")
ax.minorticks_off()

ax.set_title("Tempo de execução")
ax.set_xlabel("Número de bilhetes (log)")
ax.set_ylabel("Tempo total (ms)")

ax.grid(True, which="major", linestyle="--", linewidth=0.4, alpha=0.6)

# ---------------------------------------------------------------
# Ajustes finais
# ---------------------------------------------------------------
fig.tight_layout()
fig.savefig("comparison_side_by_side.pdf", format="pdf", bbox_inches="tight")
plt.show()
