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

# Conversões numéricas
df["tickets"] = pd.to_numeric(df["tickets"], errors="coerce")
df["total"] = pd.to_numeric(df["total"], errors="coerce")
df["durationMs"] = pd.to_numeric(df["durationMs"], errors="coerce")

# Contratos únicos
contracts = df["contract"].unique()

# Paleta discreta (tons distintos porém suaves)
colors = ["#1f77b4", "#ff7f0e", "#2ca02c"]

# ------------------- Gráfico 1: Consumo de gás -------------------
plt.figure(figsize=(4.5, 3.3))
for contract, color in zip(contracts, colors):
    subset = df[df["contract"] == contract]
    plt.plot(subset["tickets"], subset["total"],
             marker="o", markersize=4, linewidth=1.2,
             label=contract, color=color)

plt.xscale("log")
plt.yscale("log")
plt.minorticks_off()
plt.xlabel("Número de bilhetes (escala logarítmica)")
plt.ylabel("Gás total consumido")

plt.minorticks_on()  # mantém minor ticks, mas sem grid
plt.grid(True, which="major", linestyle="--", linewidth=0.4, alpha=0.6)

plt.legend(frameon=False, loc="upper left")
plt.tight_layout()
plt.savefig("gas_comparison_clean.pdf", format="pdf", bbox_inches="tight")
plt.show()


# ------------------- Gráfico 2: Tempo de execução -------------------
plt.figure(figsize=(4.5, 3.3))
for contract, color in zip(contracts, colors):
    subset = df[df["contract"] == contract]
    plt.plot(subset["tickets"], subset["durationMs"],
             marker="o", markersize=4, linewidth=1.2,
             label=contract, color=color)

plt.xscale("log")
plt.yscale("log")
plt.minorticks_off()
plt.xlabel("Número de bilhetes (escala logarítmica)")
plt.ylabel("Tempo total de execução (ms)")

plt.minorticks_on()
plt.grid(True, which="major", linestyle="--", linewidth=0.4, alpha=0.6)

plt.legend(frameon=False, loc="upper left")
plt.tight_layout()
plt.savefig("execution_time_clean.pdf", format="pdf", bbox_inches="tight")
plt.show()