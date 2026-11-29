"""Accuracy plots for the fire and flood models.

Reads the test scores recorded in each model card (models/*.json) and writes PNGs to ml/plots/.
All scores are from real disasters the models never saw during training (see README.md).

    pip install matplotlib
    python ml/plot_accuracy.py            # -> ml/plots/*.png
"""
import json
import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS, OUT = os.path.join(HERE, "models"), os.path.join(HERE, "plots")

# Palette: validated categorical slots 1-3 (blue, orange, aqua) + neutral inks.
BLUE, ORANGE, AQUA = "#2a78d6", "#eb6834", "#1baf7a"
INK, INK2, MUTED, GRID, SURFACE = "#0b0b0b", "#52514e", "#8a8984", "#e4e3df", "#fcfcfb"
SEQ = matplotlib.colors.LinearSegmentedColormap.from_list("seq_blue", ["#f3f7fd", "#9cc3ef", "#2a78d6", "#0e3f7c"])

plt.rcParams.update({
    "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
    "font.size": 10, "axes.edgecolor": GRID, "axes.labelcolor": INK2, "text.color": INK,
    "xtick.color": INK2, "ytick.color": INK2, "axes.titleweight": "bold", "axes.titlesize": 12,
    "axes.titlelocation": "left", "axes.spines.top": False, "axes.spines.right": False,
    "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.8, "axes.axisbelow": True,
})


def card(name):
    with open(os.path.join(MODELS, f"{name}.json")) as f:
        return json.load(f)


def detection_scores():
    """Precision / recall / F1 / IoU of each detection model on its unseen test disaster."""
    fire, w1, w2 = card("fire_s2"), card("water_s2"), card("water_s2_v2")
    b, w = fire["test_on_unseen_real_events"]["burnt"], w1["test_on_unseen_real_events"]["water"]
    v2 = w2["test_flood_change_emilia_romagna_2023"]
    # The ensemble has no card of its own; its scores are recorded in README.md (flood_ensemble.py).
    ens = {"precision": 0.76, "recall": 0.62, "f1": 0.69}
    return [
        ("fire_s2 · burnt area\nWest Spain 2025", "fire", b),
        ("water_s2 · water\nEmilia-Romagna 2023", "flood", w),
        ("water_s2_v2 · flood change\nEmilia-Romagna 2023", "flood", v2),
        ("Ensemble (v1 + v2) · flood\nEmilia-Romagna 2023", "flood", ens),
    ]


def plot_detection_bars(rows):
    metrics = [("precision", "Precision", BLUE), ("recall", "Recall", ORANGE), ("f1", "F1", AQUA)]
    fig, ax = plt.subplots(figsize=(9, 5.6))
    h, gap = 0.24, 0.03
    y = np.arange(len(rows))[::-1]
    for k, (key, label, color) in enumerate(metrics):
        vals = [r[2][key] for r in rows]
        pos = y + (1 - k) * (h + gap)
        ax.barh(pos, vals, height=h, color=color, label=label, edgecolor=SURFACE, linewidth=1)
        for p, v in zip(pos, vals):
            ax.text(v + 0.01, p, f"{v:.2f}", va="center", fontsize=8.5, color=INK2)
    ax.set_yticks(y, [r[0] for r in rows])
    ax.set_xlim(0, 1.08)
    ax.set_xticks(np.linspace(0, 1, 6))
    ax.grid(axis="y", visible=False)
    ax.tick_params(axis="y", length=0)
    ax.set_xlabel("Score (1 = perfect match with the official Copernicus EMS / UNOSAT map)")
    ax.set_title("Detection accuracy on unseen real disasters")
    ax.legend(ncol=3, loc="upper left", bbox_to_anchor=(0, 1.0), frameon=False, fontsize=9)
    ax.axhline(y[0] - 0.5, color=GRID, lw=1)
    ax.text(1.07, y[0] + 0.42, "FIRE", ha="right", fontsize=8, color=MUTED, weight="bold")
    ax.text(1.07, y[1] + 0.42, "FLOOD", ha="right", fontsize=8, color=MUTED, weight="bold")
    fig.tight_layout()
    return fig


def plot_precision_recall(rows):
    fig, ax = plt.subplots(figsize=(6.4, 6))
    r = np.linspace(0.01, 1, 400)
    for f1 in (0.5, 0.6, 0.7, 0.8, 0.9):
        p = f1 * r / (2 * r - f1)
        m = (p > 0) & (p <= 1)
        ax.plot(r[m], p[m], color=GRID, lw=1, zorder=1)
        ax.text(0.99, f1 / (2 - f1) - 0.012, f"F1 {f1:.1f}", ha="right", va="top", fontsize=8, color=MUTED)
    style = {"fire": (ORANGE, "o"), "flood": (BLUE, "s")}
    offsets = [(-4, -16, "right"), (8, -12, "left"), (8, 4, "left"), (-8, 6, "right")]
    for (name, kind, s), (dx, dy, ha) in zip(rows, offsets):
        color, marker = style[kind]
        ax.scatter(s["recall"], s["precision"], s=90, color=color, marker=marker, edgecolor=SURFACE, linewidth=2, zorder=3)
        ax.annotate(name.split("\n")[0], (s["recall"], s["precision"]), xytext=(dx, dy), textcoords="offset points",
                    ha=ha, fontsize=8.5, color=INK2)
    ax.scatter([], [], color=ORANGE, marker="o", label="Fire model")
    ax.scatter([], [], color=BLUE, marker="s", label="Flood models")
    ax.legend(loc="lower left", frameon=False, fontsize=9)
    ax.set(xlim=(0.3, 1.02), ylim=(0.3, 1.02), xlabel="Recall (share of the real area found)",
           ylabel="Precision (share of the detection that is real)")
    ax.set_aspect("equal")
    ax.set_title("Precision vs recall, with F1 contours")
    fig.tight_layout()
    return fig


def confusion(card_scores, neg, pos):
    """Rebuild the pixel confusion matrix from per-class recall, precision and pixel support."""
    P, N = card_scores[pos]["pixels_or_samples"], card_scores[neg]["pixels_or_samples"]
    tp = card_scores[pos]["recall"] * P
    fp = tp / card_scores[pos]["precision"] - tp
    return np.array([[N - fp, fp], [P - tp, tp]])  # rows: true neg / true pos; cols: predicted neg / pos


def plot_confusion():
    specs = [("fire_s2", "unburnt", "burnt", "fire_s2 · West Spain 2025"),
             ("water_s2", "land", "water", "water_s2 · Emilia-Romagna 2023")]
    fig, axes = plt.subplots(1, 2, figsize=(10, 4.6))
    for ax, (name, neg, pos, title) in zip(axes, specs):
        cm = confusion(card(name)["test_on_unseen_real_events"], neg, pos)
        norm = cm / cm.sum(axis=1, keepdims=True)
        ax.imshow(norm, cmap=SEQ, vmin=0, vmax=1)
        for i in range(2):
            for j in range(2):
                ax.text(j, i, f"{norm[i, j]:.1%}\n{cm[i, j] / 1e3:,.0f}k px", ha="center", va="center", fontsize=10,
                        color="white" if norm[i, j] > 0.55 else INK)
        ax.set_xticks([0, 1], [neg, pos])
        ax.set_yticks([0, 1], [neg, pos])
        ax.set_xlabel("Predicted")
        ax.set_ylabel("Official map")
        ax.grid(False)
        for s in ax.spines.values():
            s.set_visible(False)
        ax.tick_params(length=0)
        acc = np.trace(cm) / cm.sum()
        ax.set_title(f"{title}\npixel accuracy {acc:.1%}", fontsize=11)
    fig.suptitle("Pixel confusion matrices (row-normalised)", x=0.02, ha="left", weight="bold", fontsize=12)
    fig.text(0.02, 0.01, "Rebuilt from the per-class precision, recall and pixel counts in each model card.",
             fontsize=8, color=MUTED)
    fig.tight_layout(rect=(0, 0.03, 1, 1))
    return fig


def plot_risk():
    flood, fire = card("risk_flood"), card("risk_fire")
    sets = [("Flood risk", flood, BLUE), ("Wildfire risk", fire, ORANGE)]
    n = [len(c["validation_on_real_events"]) for _, c, _ in sets]
    fig, axes = plt.subplots(2, 2, figsize=(11, 7.5), gridspec_kw={"height_ratios": n, "width_ratios": [1, 1]})
    for row, (label, c, color) in enumerate(sets):
        ev = sorted(c["validation_on_real_events"].items(), key=lambda kv: kv[1]["auc"])
        names = [k.replace("_", " ") for k, _ in ev]
        y = np.arange(len(ev))
        for col, (key, ref, ref_label, mean_key, xlabel) in enumerate([
            ("auc", 0.5, "random 0.5", "mean_auc", "AUC (ranking of real burnt/flooded pixels)"),
            ("share_of_real_area_in_top20pct_risk", 0.2, "random 20%", "mean_share_in_top20pct",
             "Share of the real area inside the riskiest 20% of the map"),
        ]):
            ax = axes[row, col]
            v = np.array([e[key] for _, e in ev])
            ax.hlines(y, ref, v, color=color, alpha=0.35, lw=2)
            ax.scatter(v, y, s=64, color=color, edgecolor=SURFACE, linewidth=2, zorder=3)
            ax.axvline(ref, color=INK2, lw=1, ls=(0, (3, 3)))
            mean = c["summary"][mean_key]
            ax.axvline(mean, color=color, lw=1.5)
            ax.text(mean, len(ev) - 0.35, f" mean {mean:.2f}", color=INK, fontsize=8.5, va="bottom")
            ax.text(ref, -0.75, f"{ref_label} ", color=MUTED, fontsize=8, ha="right", va="center")
            ax.set_yticks(y, names if col == 0 else [""] * len(y))
            ax.set_ylim(-1, len(ev))
            ax.set_xlim((0.4, 1.0) if key == "auc" else (0, 1.0))
            ax.grid(axis="y", visible=False)
            ax.tick_params(axis="y", length=0)
            if row == 1:
                ax.set_xlabel(xlabel)
            if col == 0:
                ax.set_title(f"{label} · {len(ev)} real events")
    fig.suptitle("Risk-map validation on real events (higher is better)", x=0.01, ha="left", weight="bold", fontsize=13)
    fig.tight_layout()
    return fig


def main():
    os.makedirs(OUT, exist_ok=True)
    rows = detection_scores()
    figs = {
        "detection_scores.png": plot_detection_bars(rows),
        "precision_recall.png": plot_precision_recall(rows),
        "confusion_matrices.png": plot_confusion(),
        "risk_validation.png": plot_risk(),
    }
    for name, fig in figs.items():
        path = os.path.join(OUT, name)
        fig.savefig(path, dpi=160)
        plt.close(fig)
        print(path)


if __name__ == "__main__":
    main()
