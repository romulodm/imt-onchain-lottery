#!/usr/bin/env python3
"""
Gera as figuras de dados do artigo a partir de data/raw/.

IDIOMA. Todo texto de figura (rótulo, legenda, anotação) sai em INGLÊS, que é
o padrão (FIG_LANG=en) e grava em figures/. FIG_LANG=pt gera as mesmas figuras
em português em figures/pt/, para apresentações. Comentários e docstrings
seguem em português.

TIPOGRAFIA PADRONIZADA. Todas as figuras do artigo, inclusive os diagramas
TikZ em figures/src/diagrams/, usam:

  - a mesma família: Times, resolvida em SERIF_CANDIDATES conforme o que a
    máquina tem instalado, e mathptmx nos diagramas. É a família do corpo do
    texto no template sbc2025 da iSys;
  - o mesmo corpo: TEXT_PT, aplicado a rótulos de eixo, marcas, legendas e
    anotações, sem exceção. Não há tamanho ad-hoc em nenhuma chamada;
  - a mesma altura: FIG_H, para os dois perfis de largura.

DIMENSIONAMENTO. O artigo é de duas colunas, então cada figura é desenhada no
tamanho em que vai ser impressa, e nunca escalada depois:

  - perfil COLUNA (COL_IN): painel único, inserido com
    \\includegraphics[width=\\linewidth] dentro de figure;
  - perfil PÁGINA (PAGE_IN): dois painéis, inserido com
    \\includegraphics[width=\\textwidth] dentro de figure*.

COL_PT e PAGE_PT são \\columnwidth e \\textwidth do sbc2025.cls, medidos com
\\typeout{\\the\\columnwidth}. Qualquer diferença faz o LaTeX escalar a figura,
e o corpo da fonte impressa deixa de ser TEXT_PT. Se o template mudar, remeça
e ajuste as duas constantes aqui e o \\figwidth dos três diagramas.

ACESSIBILIDADE (revisão 3 apontou as figuras do evento como ilegíveis):
paleta categórica validada para deuteranopia, protanopia e tritanopia; cada
série tem cor, marcador E tipo de linha distintos, de modo que a identidade
nunca depende só da cor; 300 dpi, PDF vetorial.

Uso: python3 figures/src/build_figures.py
"""
import csv
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter, MaxNLocator

import os

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
LANG = os.environ.get("FIG_LANG", "en")
OUT = ROOT / "figures" / ("pt" if LANG == "pt" else "")
OUT.mkdir(parents=True, exist_ok=True)

# Todo texto de figura passa por T(); as chaves são o texto em português.
EN = {
    "Merkle off-chain (base)": "Off-chain Merkle (baseline)",
    "IMT on-chain (este trabalho)": "On-chain IMT (this work)",
    "Array explícito": "Explicit array",
    "Mapping indexado": "Indexed mapping",
    "Número de bilhetes": "Number of tickets",
    "Gas total por rodada": "Total gas per round",
    "Número de compras (1.000 bilhetes)": "Number of purchases (1,000 tickets)",
    "cruzamento extrapolado:": "extrapolated crossover:",
    "compras vs": "purchases vs",
    "limiar: 1% da arrecadação": "threshold: 1% of revenue",
    "Preço do bilhete (US$)": "Ticket price (US$)",
    "Fração da arrecadação": "Share of revenue",
    "preço do gas (gwei)": "gas price (gwei)",
    "verificação de prova": "proof verification",
    "inserção (média)": "insertion (mean)",
    "implantação do núcleo ÷ 20": "core deployment ÷ 20",
    "Profundidade da árvore $D$": "Tree depth $D$",
    "observada": "observed",
    "Níveis atualizados $k$": "Updated levels $k$",
    "Frequência": "Frequency",
    "Gas médio de inserção": "Mean insertion gas",
    "Folhas no registro": "Leaves in the registry",
    "Chamadas RPC (projetadas)": "RPC calls (projected)",
    "Memória viva de pico (MB)": "Peak live memory (MB)",
    "medido (1.024 folhas, nó local)": "measured (1,024 leaves, local node)",
    "nível por nível, O(n)": "level by level, O(n)",
    "incremental, O(D)": "incremental, O(D)",
    "servidor": "server", "cliente leve": "light client", "navegador": "browser",
    "mapping": "mapping", "array": "array",
}
T = (lambda t: EN.get(t, t)) if LANG == "en" else (lambda t: t)
NUM_SEP = "," if LANG == "en" else "."

# ── Geometria de impressão ──────────────────────────────────────────────────
# Medidos no sbc2025.cls com \the\columnwidth e \the\textwidth. Em pt TeX,
# convertidos aqui para não arredondar: 1 pt TeX = 1/72,27 pol.
TEX_PT = 1 / 72.27
COL_PT = 240.0    # \columnwidth
PAGE_PT = 498.0   # \textwidth
COL_IN = COL_PT * TEX_PT     # 3,3209 pol
PAGE_IN = PAGE_PT * TEX_PT   # 6,8908 pol
FIG_H = 2.35                 # mesma altura nos dois perfis

# ── Tipografia: um único corpo para todo texto de figura ────────────────────
TEXT_PT = 8

# A família é resolvida em tempo de execução, não fixada, porque o nome muda
# de máquina para máquina: Linux com TeX Live tem "TeX Gyre Termes", Windows
# tem "Times New Roman". Todas as candidatas abaixo são o mesmo desenho de
# Times, com as mesmas métricas. Se fixássemos um nome só, o matplotlib
# cairia silenciosamente em DejaVu Sans no mathtext e a figura sairia com
# duas famílias, que é exatamente o que estamos evitando.
SERIF_CANDIDATES = [
    "TeX Gyre Termes",    # TeX Live / MiKTeX em Linux e macOS
    "Nimbus Roman",       # URW, distribuições Linux
    "Times New Roman",    # Windows e macOS
    "Liberation Serif",   # métrica de Times, comum em Linux
    "Tinos",
]

def resolve_serif():
    """Primeira família Times disponível nesta máquina."""
    from matplotlib import font_manager
    have = {f.name for f in font_manager.fontManager.ttflist}
    for name in SERIF_CANDIDATES:
        if name in have:
            return name
    return None

SERIF = resolve_serif()
if SERIF is None:
    SERIF = "DejaVu Serif"
    print("  AVISO: nenhuma fonte Times encontrada; usando DejaVu Serif.")
    print("         As figuras NÃO vão bater com o corpo do texto do artigo.")
    print("         Instale uma destas: " + ", ".join(SERIF_CANDIDATES))
else:
    print(f"  Família das figuras: {SERIF}")

# Paleta categórica validada
BLUE, ORANGE, AQUA, YELLOW = "#2a78d6", "#eb6834", "#1baf7a", "#eda100"
INK, INK2, GRID = "#0b0b0b", "#52514e", "#d8d7d2"

STYLE = {
    "Lottery":           dict(color=BLUE,   marker="o", ls="-",  label=T("Merkle off-chain (base)")),
    "LotteryIMT": dict(color=ORANGE, marker="s", ls="--", label=T("IMT on-chain (este trabalho)")),
    "LotteryArray":      dict(color=AQUA,   marker="^", ls="-.", label=T("Array explícito")),
    "LotteryIndexed":    dict(color=YELLOW, marker="D", ls=":",  label=T("Mapping indexado")),
}
ORDER = ["Lottery", "LotteryIMT", "LotteryArray", "LotteryIndexed"]

RC = {
    # família e corpo, idênticos em toda figura
    "font.family": "serif",
    "font.serif": [SERIF],
    "mathtext.fontset": "custom",
    "mathtext.rm": SERIF,
    "mathtext.it": f"{SERIF}:italic",
    "mathtext.bf": f"{SERIF}:bold",
    "mathtext.cal": f"{SERIF}:italic",
    "mathtext.tt": SERIF,
    "mathtext.sf": SERIF,
    "mathtext.default": "it",
    "font.size": TEXT_PT,
    "axes.labelsize": TEXT_PT,
    "axes.titlesize": TEXT_PT,
    "legend.fontsize": TEXT_PT,
    "legend.title_fontsize": TEXT_PT,
    "xtick.labelsize": TEXT_PT,
    "ytick.labelsize": TEXT_PT,
    # traço, idêntico em toda figura
    "lines.linewidth": 1.2,
    "lines.markersize": 3.4,
    "axes.edgecolor": INK2,
    "axes.linewidth": 0.5,
    "grid.color": GRID,
    "grid.linewidth": 0.4,
    # saída
    "pdf.fonttype": 42,
    "figure.dpi": 300,
    "savefig.dpi": 300,
    "savefig.bbox": "standard",   # NUNCA "tight": recortar muda a largura
                                  # do PDF e o LaTeX passa a reescalar
    "figure.constrained_layout.use": True,
    "figure.constrained_layout.h_pad": 0.01,
    "figure.constrained_layout.w_pad": 0.01,
    "figure.constrained_layout.hspace": 0.0,
    "figure.constrained_layout.wspace": 0.04,
}
plt.rcParams.update(RC)


def read(name):
    with open(RAW / name) as f:
        return list(csv.DictReader(f))


def frame(ax, xlabel, ylabel):
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.grid(True, which="major", alpha=0.7)
    ax.set_axisbelow(True)
    ax.set_xlabel(xlabel, color=INK)
    ax.set_ylabel(ylabel, color=INK)
    ax.tick_params(colors=INK2, length=2.5, width=0.5, pad=2)


def gas_fmt(v, _):
    if v >= 1e6:
        return f"{v/1e6:.0f}M"
    if v >= 1e3:
        return f"{v/1e3:.0f}k"
    return f"{v:.0f}"


def save(fig, name):
    fig.savefig(OUT / name)
    fig.savefig(str(OUT / name).replace(".pdf", ".png"), dpi=300)
    plt.close(fig)
    print(f"  -> figures/{name}")


def fit(pts):
    n = len(pts)
    sx = sum(p[0] for p in pts); sy = sum(p[1] for p in pts)
    sxx = sum(p[0] ** 2 for p in pts); sxy = sum(p[0] * p[1] for p in pts)
    a = (n * sxy - sx * sy) / (n * sxx - sx * sx)
    return a, (sy - a * sx) / n


# ── COLUNA ──────────────────────────────────────────────────────────────────
def fig_gas_tickets():
    rows = read("gas_comparison.csv")
    fig, ax = plt.subplots(figsize=(COL_IN, FIG_H))
    for c in ORDER:
        # total_required: ciclo que a rodada exige (sem a publicação opcional
        # da raiz na IMT on-chain; com o commit obrigatório nas bases)
        pts = sorted((int(r["tickets"]), int(r["total_required"])) for r in rows if r["contract"] == c)
        if not pts:
            continue
        xs, ys = zip(*pts)
        s = STYLE[c]
        ax.plot(xs, ys, color=s["color"], marker=s["marker"], ls=s["ls"], label=s["label"])
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.yaxis.set_major_formatter(FuncFormatter(gas_fmt))
    frame(ax, T("Número de bilhetes"), T("Gas total por rodada"))
    ax.legend(frameon=False, loc="upper left", handlelength=2.0,
              borderpad=0.1, labelspacing=0.2, handletextpad=0.4)
    ax.set_ylim(top=ax.get_ylim()[1] * 12)
    save(fig, "gas-tickets.pdf")


def fig_gas_buyers():
    rows = read("gas_buyers.csv")
    fig, ax = plt.subplots(figsize=(COL_IN, FIG_H))
    series = {}
    for c in ORDER:
        pts = sorted((int(r["buyers"]), int(r["total_required"])) for r in rows if r["contract"] == c)
        if not pts:
            continue
        series[c] = pts
        xs, ys = zip(*pts)
        s = STYLE[c]
        ax.plot(xs, ys, color=s["color"], marker=s["marker"], ls=s["ls"], label=s["label"])

    # Sem anotacao de cruzamento: com 1.000 bilhetes o numero de compras nao
    # passa de 1.000, e a intersecao das retas (~2.579 / ~4.973) cai fora do
    # dominio do cenario. Ver Secao 5.2 do artigo.
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.yaxis.set_major_formatter(FuncFormatter(gas_fmt))
    frame(ax, T("Número de compras (1.000 bilhetes)"), T("Gas total por rodada"))
    ax.legend(frameon=False, loc="upper left", handlelength=2.0,
              borderpad=0.1, labelspacing=0.2, handletextpad=0.4)
    ax.set_ylim(top=ax.get_ylim()[1] * 45)
    save(fig, "gas-buyers.pdf")


def fig_limiar():
    rows = read("economics.csv")
    fig, ax = plt.subplots(figsize=(COL_IN, FIG_H))
    regimes = sorted({float(r["gas_price_gwei"]) for r in rows})
    ramp = ["#9ec5f4", "#6da7ec", "#3987e5", "#256abf", "#184f95", "#104281"]
    marks = ["o", "s", "^", "D", "v", "P"]
    for i, g in enumerate(regimes):
        pts = sorted((float(r["ticket_price_usd"]), float(r["overhead_ratio"]))
                     for r in rows if float(r["gas_price_gwei"]) == g)
        xs, ys = zip(*pts)
        ax.plot(xs, ys, color=ramp[i % len(ramp)], marker=marks[i % len(marks)],
                ls="-", label=f"{g:g}")
    ax.axhline(0.01, color=ORANGE, lw=1.0, ls="--")
    ax.annotate(T("limiar: 1% da arrecadação"), xy=(0.03, 0.40), xycoords="axes fraction",
                color=ORANGE,
                bbox=dict(boxstyle="round,pad=0.2", fc="#fcfcfb", ec="none"))
    ax.set_xscale("log"); ax.set_yscale("log")
    ax.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v*100:g}%"))
    frame(ax, T("Preço do bilhete (US$)"), T("Fração da arrecadação"))
    ax.legend(frameon=False, loc="lower left", ncol=2, title=T("preço do gas (gwei)"),
              handlelength=1.6, borderpad=0.1, labelspacing=0.15,
              columnspacing=0.8, handletextpad=0.3)
    save(fig, "limiar.pdf")


def fig_profundidade():
    rows = read("depth.csv")
    fig, ax = plt.subplots(figsize=(COL_IN, FIG_H))
    for op, s, lab in (
        ("verify", dict(color=ORANGE, marker="s", ls="--"), T("verificação de prova")),
        ("insert_mean", dict(color=BLUE, marker="o", ls="-"), T("inserção (média)")),
        ("deploy", dict(color=AQUA, marker="^", ls="-."), T("implantação do núcleo ÷ 20")),
    ):
        pts = sorted((int(r["depth"]), int(r["gas"])) for r in rows if r["operation"] == op)
        if not pts:
            continue
        xs, ys = zip(*pts)
        if op == "deploy":
            ys = tuple(y / 20 for y in ys)
        ax.plot(xs, ys, label=lab, **s)
    ax.yaxis.set_major_formatter(FuncFormatter(gas_fmt))
    frame(ax, T("Profundidade da árvore $D$"), "Gas")
    ax.set_xticks([16, 20, 24, 28, 32])
    ax.set_ylim(0, 122000)
    ax.legend(frameon=False, loc="upper left", ncol=1, handlelength=2.0,
              borderpad=0.1, labelspacing=0.2, handletextpad=0.4)
    save(fig, "profundidade.pdf")


# ── PÁGINA (dois painéis) ───────────────────────────────────────────────────
def fig_amortizado():
    rows = read("amortized.csv")
    n = len(rows)
    counts, gas = {}, {}
    for r in rows:
        k = int(r["levels_updated"])
        counts[k] = counts.get(k, 0) + 1
        gas.setdefault(k, []).append(int(r["gas"]))
    ks = sorted(counts)
    obs = [counts[k] / n for k in ks]
    theo = [2.0 ** -k for k in ks]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(PAGE_IN, FIG_H))
    ax1.bar([k - 0.2 for k in ks], obs, width=0.4, color=BLUE, label=T("observada"))
    ax1.bar([k + 0.2 for k in ks], theo, width=0.4, color=ORANGE, label="$2^{-k}$")
    ax1.set_yscale("log")
    ax1.xaxis.set_major_locator(MaxNLocator(integer=True))
    frame(ax1, T("Níveis atualizados $k$"), T("Frequência"))
    ax1.legend(frameon=False)

    means = [sum(gas[k]) / len(gas[k]) for k in ks]
    ax2.plot(ks, means, color=AQUA, marker="^", ls="-.")
    ax2.yaxis.set_major_formatter(FuncFormatter(gas_fmt))
    ax2.xaxis.set_major_locator(MaxNLocator(integer=True))
    frame(ax2, T("Níveis atualizados $k$"), T("Gas médio de inserção"))
    save(fig, "amortizado.pdf")


def fig_auditoria():
    """Esquerda: chamadas RPC até recuperar os eventos, por perfil de página
    (projeção a partir do ponto medido no nó local). Direita: memória viva de
    pico da reconstrução, por implementação do verificador, com a faixa
    mínimo-máximo das repetições."""
    ret = read("audit_retrieval.csv")
    rec = read("audit.csv")
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(PAGE_IN, FIG_H))

    profs = ["servidor", "cliente_leve", "navegador"]
    names = {"servidor": T("servidor"), "cliente_leve": T("cliente leve"), "navegador": T("navegador")}
    styles = [dict(color=BLUE, marker="o", ls="-"),
              dict(color=ORANGE, marker="s", ls="--"),
              dict(color=AQUA, marker="^", ls="-.")]
    for p, st in zip(profs, styles):
        pts = sorted((int(r["leaves"]), int(r["rpc_calls"]))
                     for r in ret if r["profile"] == p and r["measurement"] == "projetado")
        if not pts:
            continue
        xs, ys = zip(*pts)
        ax1.plot(xs, ys, label=names[p], **st)
        meas = [(int(r["leaves"]), int(r["rpc_calls"])) for r in ret
                if r["profile"] == p and r["measurement"] != "projetado"]
        for x, y in meas:
            ax1.plot([x], [y], marker=st["marker"], ls="none", mfc="none",
                     mec=st["color"], mew=1.2, ms=8)
    ax1.plot([], [], marker="o", ls="none", mfc="none", mec=INK2, ms=8,
             label=T("medido (1.024 folhas, nó local)"))
    ax1.set_xscale("log"); ax1.set_yscale("log")
    ax1.set_ylim(top=3e4)   # espaço para a legenda acima das curvas
    frame(ax1, T("Folhas no registro"), T("Chamadas RPC (projetadas)"))
    ax1.legend(frameon=False, loc="upper left")

    for alg, st, lab in (("nivel", dict(color=ORANGE, marker="s", ls="--"), T("nível por nível, O(n)")),
                         ("incremental", dict(color=BLUE, marker="o", ls="-"), T("incremental, O(D)"))):
        pts = sorted((int(r["leaves"]), float(r["peak_mb_median"]),
                      float(r["peak_mb_min"]), float(r["peak_mb_max"]))
                     for r in rec if r["algorithm"] == alg)
        if not pts:
            continue
        xs = [p[0] for p in pts]; med = [max(p[1], 0.01) for p in pts]
        lo = [max(p[2], 0.01) for p in pts]; hi = [max(p[3], 0.01) for p in pts]
        ax2.plot(xs, med, label=lab, **st)
        ax2.fill_between(xs, lo, hi, color=st["color"], alpha=0.18, lw=0)
    ax2.set_xscale("log"); ax2.set_yscale("log")
    frame(ax2, T("Folhas no registro"), T("Memória viva de pico (MB)"))
    ax2.legend(frameon=False, loc="upper left")
    save(fig, "auditoria.pdf")


if __name__ == "__main__":
    print("Gerando figuras a partir de data/raw/ ...")
    fig_gas_tickets()
    fig_gas_buyers()
    fig_limiar()
    fig_profundidade()
    fig_amortizado()
    fig_auditoria()
    print("Pronto.")
