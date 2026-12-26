"""Trains the piece classifier. With --holdout, scores it on piece styles it never saw."""
import argparse, json, os, time
from multiprocessing import Pool
import numpy as np
import torch
from torch import nn
from boards import CLASSES, CLIP, HERE, SIZE, cut, load_styles, sample
from PIL import Image

SAMPLE = "r5rk/1R3p1p/4p3/2Np1p2/p1nP4/P1P3PP/3q1PK1/1Q2R3"


def chunk(job):
    seed, count, names = job
    styles, rng = load_styles(), np.random.default_rng(seed)
    xs, ys = zip(*(sample(styles, names, rng) for _ in range(count)))
    return np.uint8(np.concatenate(xs) * 255), np.concatenate(ys)


def generate(seed, boards, names, workers):
    with Pool(workers) as pool:
        parts = pool.map(chunk, [(seed + i, 50, names) for i in range(boards // 50)], chunksize=1)
    x, y = (np.concatenate(p) for p in zip(*parts))
    return torch.from_numpy(x)[:, None], torch.from_numpy(y)


class Net(nn.Module):
    def __init__(self, widths=(16, 32, 64), hidden=96):
        super().__init__()
        layers, last = [], 1
        for w in widths:
            for _ in range(2):
                layers += [nn.Conv2d(last, w, 3, padding=1), nn.BatchNorm2d(w), nn.ReLU()]
                last = w
            layers.append(nn.MaxPool2d(2))
        self.features = nn.Sequential(*layers)
        self.head = nn.Sequential(nn.Flatten(), nn.Dropout(0.3), nn.Linear(last * (SIZE // 8) ** 2, hidden), nn.ReLU(), nn.Dropout(0.2), nn.Linear(hidden, len(CLASSES)))

    def forward(self, x):
        return self.head(self.features(x))


def accuracy(net, x, y, dev):
    net.eval()
    with torch.no_grad():
        p = torch.cat([net(b.to(dev).float() / 255).argmax(1).cpu() for b in x.split(4096)])
    ok = p == y
    return ok.float().mean().item(), ok.view(-1, 64).all(1).float().mean().item(), p


def real_sample():
    a = np.asarray(Image.open(HERE + "/../tests/fixtures/woodcut-diagram.png").convert("L"), np.float32) / 255
    x0, y0, x1, y1 = 83, 42, 735, 695
    lo, hi = np.percentile(a[y0:y1, x0:x1], CLIP)
    x = cut(np.clip(a, lo, hi), x0, y0, (x1 - x0) / 8, (y1 - y0) / 8)
    rows = "".join("".join("." * int(c) if c.isdigit() else c for c in row) for row in SAMPLE.split("/"))
    return torch.from_numpy(np.uint8(x * 255))[:, None], torch.tensor([CLASSES.index(c) for c in rows])


def export(net, path):
    """Folds batch norm into the convolutions and stores 16-bit weights with a scale per tensor."""
    tensors, blob = [], b""
    def add(name, t):
        nonlocal blob
        a = t.detach().cpu().numpy().astype(np.float64)
        scale = float(abs(a).max() / 32767) or 1.0
        blob += np.round(a / scale).astype("<i2").tobytes()
        tensors.append({"name": name, "shape": list(a.shape), "scale": scale})
    mods = list(net.features)
    for i, m in enumerate(mods):
        if isinstance(m, nn.Conv2d):
            bn = mods[i + 1]
            g = bn.weight / torch.sqrt(bn.running_var + bn.eps)
            add("conv", m.weight * g[:, None, None, None])
            add("bias", (m.bias - bn.running_mean) * g + bn.bias)
        elif isinstance(m, nn.MaxPool2d):
            tensors.append({"name": "pool"})
    for m in net.head:
        if isinstance(m, nn.Linear):
            add("dense", m.weight); add("bias", m.bias)
    os.makedirs(path, exist_ok=True)
    open(path + "/pieces.bin", "wb").write(blob)
    json.dump({"classes": CLASSES, "size": SIZE, "layers": tensors}, open(path + "/pieces.json", "w"))
    print("exported", len(blob), "bytes")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--holdout", default="")
    ap.add_argument("--boards", type=int, default=6000)
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--export", default="")
    o = ap.parse_args()
    torch.manual_seed(o.seed)
    every = sorted(load_styles()); held = [s for s in o.holdout.split(",") if s]
    names = [s for s in every if s not in held]
    t = time.time()
    x, y = generate(o.seed * 100000, o.boards, names, o.workers)
    tests = {"seen styles": generate(77000000, 300, names, o.workers)}
    for h in held: tests["unseen " + h] = generate(88000000, 300, [h], o.workers)
    print(f"{len(y)} squares in {time.time() - t:.0f}s", flush=True)
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    net = Net().to(dev)
    print(sum(p.numel() for p in net.parameters()), "weights")
    opt = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=0.02)
    batch = 512; steps = o.epochs * (len(y) // batch)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 4e-3, total_steps=steps, pct_start=0.2)
    lossf = nn.CrossEntropyLoss(label_smoothing=0.02)
    for e in range(o.epochs):
        net.train(); total = 0.0
        order = torch.randperm(len(y))
        for i in range(len(y) // batch):
            b = order[i * batch:(i + 1) * batch]
            loss = lossf(net(x[b].to(dev).float() / 255), y[b].to(dev))
            opt.zero_grad(); loss.backward(); opt.step(); sched.step()
            if i % 50 == 0: total = loss.item()
        print(f"epoch {e + 1} loss {total:.3f} {time.time() - t:.0f}s", flush=True)
    for name, (tx, ty) in tests.items():
        a, b, _ = accuracy(net, tx, ty, dev)
        print(f"{name}: squares {a:.4f}, whole boards {b:.3f}")
    rx, ry = real_sample()
    a, _, p = accuracy(net, rx, ry, dev)
    wrong = [f"{'abcdefgh'[q % 8]}{8 - q // 8}: {CLASSES[ry[q]]} read as {CLASSES[p[q]]}" for q in range(64) if p[q] != ry[q]]
    print(f"your diagram: {int(a * 64 + .5)}/64", wrong)
    torch.save(net.state_dict(), f"{HERE}/data/net{'-holdout' if held else ''}.pt")
    if o.export: export(net, o.export)
