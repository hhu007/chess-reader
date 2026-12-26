/** Finds a chessboard in a picture and names the piece on each square. Runs entirely in the browser. */

export interface Gray {
  data: Float32Array; // 0 black to 1 white
  width: number;
  height: number;
}
/** The 8x8 playing area, in picture pixels. */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface SquareReading {
  piece: string | null; // "wK", or null for empty
  confidence: number;
}
export interface Model {
  classes: string;
  size: number;
  layers: { name: "conv" | "dense" | "bias" | "pool"; shape: number[]; weights: Float32Array }[];
}

export function toGray(rgba: ArrayLike<number>, width: number, height: number): Gray {
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const luma = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    data[i] = (luma / 255) * a + (1 - a); // transparent areas count as white paper
  }
  return { data, width, height };
}

/** Per-pixel weights for shrinking or enlarging one axis, matching Pillow's resize. */
function axisWeights(from: number, to: number, out: number, limit: number, box: boolean) {
  const scale = (to - from) / out;
  const stretch = Math.max(scale, 1);
  const support = (box ? 0.5 : 1) * stretch;
  return Array.from({ length: out }, (_, i) => {
    const center = from + (i + 0.5) * scale;
    const start = Math.max(0, Math.min(limit - 1, Math.floor(center - support + 0.5)));
    const end = Math.min(limit, Math.max(start + 1, Math.floor(center + support + 0.5)));
    const weights: number[] = [];
    let sum = 0;
    for (let p = start; p < end; p++) {
      const d = Math.abs((p + 0.5 - center) / stretch);
      const w = box ? (d <= 0.5 ? 1 : 0) : Math.max(0, 1 - d);
      weights.push(w);
      sum += w;
    }
    // Past the picture's edge, repeat the nearest pixel.
    return { start, weights: sum ? weights.map((w) => w / sum) : [1] };
  });
}

export function resample(g: Gray, f: Frame, outW: number, outH: number, box: boolean): Float32Array {
  const xs = axisWeights(f.x, f.x + f.w, outW, g.width, box);
  const ys = axisWeights(f.y, f.y + f.h, outH, g.height, box);
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    const row = new Float32Array(outW);
    ys[y].weights.forEach((wy, j) => {
      const base = (ys[y].start + j) * g.width;
      for (let x = 0; x < outW; x++) {
        const { start, weights } = xs[x];
        let sum = 0;
        for (let i = 0; i < weights.length; i++) sum += g.data[base + start + i] * weights[i];
        row[x] += sum * wy;
      }
    });
    out.set(row, y * outW);
  }
  return out;
}

function shrink(g: Gray, longest: number): { gray: Gray; scale: number } {
  const scale = Math.min(1, longest / Math.max(g.width, g.height));
  if (scale === 1) return { gray: g, scale };
  const width = Math.round(g.width * scale);
  const height = Math.round(g.height * scale);
  const data = resample(g, { x: 0, y: 0, w: g.width, h: g.height }, width, height, true);
  return { gray: { data, width, height }, scale };
}

// ---------------------------------------------------------------- finding the board

/** Sums of all pixels above and left of a point, so any rectangle's average takes four lookups. */
function integral(g: Gray) {
  const stride = g.width + 1;
  const sums = new Float64Array(stride * (g.height + 1));
  for (let y = 0; y < g.height; y++) {
    let row = 0;
    for (let x = 0; x < g.width; x++) {
      row += g.data[y * g.width + x];
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
  }
  const mean = (x0: number, y0: number, x1: number, y1: number) => {
    const a = Math.round(x0), b = Math.round(y0);
    const c = Math.max(a + 1, Math.round(x1)), d = Math.max(b + 1, Math.round(y1));
    return (sums[d * stride + c] - sums[b * stride + c] - sums[d * stride + a] + sums[b * stride + a]) / ((c - a) * (d - b));
  };
  return { mean, sums, stride };
}

type Mean = ReturnType<typeof integral>["mean"];

/**
 * How strongly the corners of 64 cells alternate light and dark, starting light at the top left
 * (true from either player's side). Corners are used because pieces rarely reach them.
 */
function checkerScore(mean: Mean, f: Frame, near: number, far: number): number {
  const light: number[] = [], dark: number[] = [];
  cellLevels(mean, f, near, far).forEach((v, q) => ((q + (q >> 3)) % 2 ? dark : light).push(v));
  const a = middle(light), b = middle(dark);
  return (a.mean - b.mean) / (a.sd + b.sd + 0.03);
}

/** Background brightness of each of the 64 cells. */
function cellLevels(mean: Mean, f: Frame, near: number, far: number): number[] {
  const cw = f.w / 8, ch = f.h / 8;
  const cell = (r: number, c: number) => {
    const x = f.x + c * cw, y = f.y + r * ch;
    let sum = 0, low = 1, high = 0;
    for (const [u, v] of [[near, near], [1 - far, near], [near, 1 - far], [1 - far, 1 - far]]) {
      const m = mean(x + u * cw, y + v * ch, x + (u + far - near) * cw, y + (v + far - near) * ch);
      sum += m;
      low = Math.min(low, m);
      high = Math.max(high, m);
    }
    return (sum - low - high) / 2; // the middle two, so one corner touched by a piece doesn't matter
  };
  return Array.from({ length: 64 }, (_, q) => cell(q >> 3, q % 8));
}

/**
 * How many of the 8 rows and 8 columns alternate as strongly as the board does overall, 0 to 16.
 * A frame that slid off the board by two rows scores well elsewhere but has blank rows here.
 */
function patternedLines(mean: Mean, f: Frame): number {
  const v = cellLevels(mean, f, 0.05, 0.24).map((x, q) => ((q + (q >> 3)) % 2 ? -x : x));
  const middleOf = (a: number[]) => a.sort((x, y) => x - y).slice(1, 3).reduce((x, y) => x + y) / 2;
  const contrast = (cells: number[]) => middleOf(cells.filter((x) => x >= 0)) + middleOf(cells.filter((x) => x < 0));
  const lines = Array.from({ length: 8 }, (_, i) => [
    contrast(v.filter((_x, q) => q >> 3 === i)),
    contrast(v.filter((_x, q) => q % 8 === i)),
  ]).flat();
  const usual = [...lines].sort((a, b) => a - b)[8];
  return lines.reduce((sum, c) => sum + Math.min(1, Math.max(0, c / Math.max(usual, 0.02))), 0);
}

/** Average and spread without the extremes, which are mostly large pieces and highlighted squares. */
function middle(values: number[]) {
  const kept = values.sort((a, b) => a - b).slice(4, -4);
  const mean = kept.reduce((a, b) => a + b) / kept.length;
  return { mean, sd: Math.sqrt(kept.reduce((a, b) => a + (b - mean) ** 2, 0) / kept.length) };
}

/** How good the quick look must be, compared with the best so far, to earn a full check. Low on purpose: pale boards look poor at first. */
const QUICK = 0.1;

export function findBoard(picture: Gray): Frame | null {
  const small = shrink(picture, 240);
  const g = small.gray;
  const { mean, sums, stride } = integral(g);
  const most = Math.min(g.width, g.height);
  let best: { score: number; f: Frame } = { score: 0, f: { x: 0, y: 0, w: 0, h: 0 } };
  // This loop tries every place and size, so it avoids function calls and new objects:
  // iPhone Safari can run pages without its fast compiler, where those cost seconds.
  let strongest = 0;
  const from = new Int32Array(8), to = new Int32Array(8), from2 = new Int32Array(8), to2 = new Int32Array(8);
  const lights = new Float64Array(32), darks = new Float64Array(32);
  for (let s = most; s >= Math.max(40, most * 0.3); s -= 2) {
    const cell = s / 8;
    const step = Math.max(1, Math.floor(cell / 7));
    for (let i = 0; i < 8; i++) {
      from[i] = Math.round((i + 0.05) * cell);
      to[i] = Math.max(from[i] + 1, Math.round((i + 0.24) * cell));
      from2[i] = Math.round((i + 0.76) * cell);
      to2[i] = Math.max(from2[i] + 1, Math.round((i + 0.95) * cell));
    }
    for (let y = 0; y <= g.height - s; y += step)
      for (let x = 0; x <= g.width - s; x += step) {
        // A quick look at one corner of 32 cells rules out most wrong guesses.
        let light = 0, dark = 0, light2 = 0, dark2 = 0;
        for (let r = 0; r < 8; r += 2) {
          const above = (y + from[r]) * stride + x, below = (y + to[r]) * stride + x;
          const tall = to[r] - from[r];
          for (let c = 0; c < 8; c++) {
            const a = from[c], b = to[c];
            const v = (sums[below + b] - sums[above + b] - sums[below + a] + sums[above + a]) / ((b - a) * tall);
            if (c & 1) {
              dark += v;
              dark2 += v * v;
            } else {
              light += v;
              light2 += v * v;
            }
          }
        }
        const contrast = (light - dark) / 16;
        if (contrast < 0.02) continue;
        // Compare contrast with unevenness, so a pale but regular board still counts.
        const uneven = Math.sqrt(Math.max(0, light2 / 16 - (light / 16) ** 2)) + Math.sqrt(Math.max(0, dark2 / 16 - (dark / 16) ** 2));
        const quick = contrast / (uneven + 0.03);
        if (quick < strongest * QUICK) continue;
        if (quick > strongest) strongest = quick;
        // The same measure as checkerScore, written out for speed.
        let nl = 0, nd = 0;
        for (let r = 0; r < 8; r++) {
          const row1 = (y + from[r]) * stride + x, row2 = (y + to[r]) * stride + x;
          const row3 = (y + from2[r]) * stride + x, row4 = (y + to2[r]) * stride + x;
          const tall = to[r] - from[r], tall2 = to2[r] - from2[r];
          for (let c = 0; c < 8; c++) {
            const a = from[c], b = to[c], d = from2[c], e = to2[c];
            const p = (sums[row2 + b] - sums[row1 + b] - sums[row2 + a] + sums[row1 + a]) / ((b - a) * tall);
            const q = (sums[row2 + e] - sums[row1 + e] - sums[row2 + d] + sums[row1 + d]) / ((e - d) * tall);
            const t = (sums[row4 + b] - sums[row3 + b] - sums[row4 + a] + sums[row3 + a]) / ((b - a) * tall2);
            const u = (sums[row4 + e] - sums[row3 + e] - sums[row4 + d] + sums[row3 + d]) / ((e - d) * tall2);
            const low1 = p < q ? p : q, high1 = p < q ? q : p, low2 = t < u ? t : u, high2 = t < u ? u : t;
            // The middle two of four: the larger of the lows plus the smaller of the highs.
            const v = ((low1 > low2 ? low1 : low2) + (high1 < high2 ? high1 : high2)) / 2;
            if ((r + c) & 1) darks[nd++] = v;
            else lights[nl++] = v;
          }
        }
        lights.sort();
        darks.sort();
        let sl = 0, sd = 0, sl2 = 0, sd2 = 0;
        for (let i = 4; i < 28; i++) {
          sl += lights[i]; sl2 += lights[i] * lights[i];
          sd += darks[i]; sd2 += darks[i] * darks[i];
        }
        const score = (sl - sd) / 24 /
          (Math.sqrt(Math.max(0, sl2 / 24 - (sl / 24) ** 2)) + Math.sqrt(Math.max(0, sd2 / 24 - (sd / 24) ** 2)) + 0.03);
        if (score > best.score) best = { score, f: { x, y, w: s, h: s } };
      }
  }
  if (best.score < 0.9) return null;

  // Try sliding by whole squares, in case part of the board was left out.
  const { f: start } = best;
  const fit = (f: Frame) => patternedLines(mean, f) * checkerScore(mean, f, 0.05, 0.24);
  let bestFit = fit(start) * 1.03; // move only for a clear gain
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      const f = { ...start, x: start.x + (dx * start.w) / 8, y: start.y + (dy * start.h) / 8 };
      const slack = 1.5; // the rough search can be a pixel off
      if ((dx + dy) % 2 || f.x < -slack || f.y < -slack || f.x + f.w > g.width + slack || f.y + f.h > g.height + slack) continue;
      f.x = Math.min(Math.max(0, f.x), g.width - f.w);
      f.y = Math.min(Math.max(0, f.y), g.height - f.h);
      const next = fit(f);
      if (next > bestFit) {
        bestFit = next;
        best.f = f;
      }
    }

  // Nudge each edge on a sharper copy until the pattern lines up best.
  const sharp = shrink(picture, 1000);
  const ratio = sharp.scale / small.scale;
  const fine = integral(sharp.gray).mean;
  const { width, height } = sharp.gray;
  let [l, t, r, b] = [best.f.x, best.f.y, best.f.x + best.f.w, best.f.y + best.f.h].map((v) => v * ratio);
  const score = () => checkerScore(fine, { x: l, y: t, w: r - l, h: b - t }, 0.01, 0.2);
  let top = score();
  for (let step = Math.max(2, (r - l) / 8 / 5); step >= 0.5; step /= 2)
    for (let round = 0, moved = true; moved && round < 12; round++) {
      moved = false;
      for (const [dl, dt, dr, db] of [[1, 0, 1, 0], [0, 1, 0, 1], [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]])
        for (const d of [step, -step]) {
          const old = [l, t, r, b];
          l += dl * d; t += dt * d; r += dr * d; b += db * d;
          const next = l >= 0 && t >= 0 && r <= width && b <= height ? score() : 0;
          if (next > top + 1e-6) {
            top = next;
            moved = true;
          } else [l, t, r, b] = old;
        }
    }
  const k = 1 / sharp.scale;
  return { x: l * k, y: t * k, w: (r - l) * k, h: (b - t) * k };
}

// ---------------------------------------------------------------- reading the squares

const MARGIN = 0.06;

/** Must match cut() in training/boards.py. */
export function cutSquares(g: Gray, f: Frame, size: number): Float32Array {
  const sx = f.w / 8, sy = f.h / 8;
  const x0 = Math.max(0, Math.floor(f.x - MARGIN * sx)), x1 = Math.min(g.width, Math.ceil(f.x + f.w + MARGIN * sx));
  const y0 = Math.max(0, Math.floor(f.y - MARGIN * sy)), y1 = Math.min(g.height, Math.ceil(f.y + f.h + MARGIN * sy));
  const counts = new Uint32Array(1024);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) counts[Math.round(g.data[y * g.width + x] * 1023)]++;
  const total = (x1 - x0) * (y1 - y0);
  const percentile = (p: number) => {
    let seen = 0;
    for (let i = 0; i < 1024; i++) if ((seen += counts[i]) >= total * p) return i / 1023;
    return 1;
  };
  // Keep these limits tight: in an endgame, black ink is well under 2% of the picture.
  const lo = percentile(0.001);
  const range = Math.max(percentile(0.999) - lo, 0.05);
  const level = { ...g, data: g.data.map((v) => Math.min(1, Math.max(0, (v - lo) / range))) };

  const out = new Float32Array(64 * size * size);
  for (let q = 0; q < 64; q++) {
    const cell = {
      x: f.x + ((q % 8) - MARGIN) * sx,
      y: f.y + (Math.floor(q / 8) - MARGIN) * sy,
      w: (1 + 2 * MARGIN) * sx,
      h: (1 + 2 * MARGIN) * sy,
    };
    out.set(resample(level, cell, size, size, sx > 40), q * size * size);
  }
  return out;
}

export function decodeModel(
  info: { classes: string; size: number; layers: { name: string; shape?: number[]; scale?: number }[] },
  bytes: ArrayBuffer,
): Model {
  const all = new Int16Array(bytes);
  let at = 0;
  const layers = info.layers.map(({ name, shape = [], scale = 1 }) => {
    const count = shape.length ? shape.reduce((a, b) => a * b) : 0;
    const weights = Float32Array.from(all.subarray(at, at + count), (v) => v * scale);
    at += count;
    return { name: name as Model["layers"][number]["name"], shape, weights };
  });
  return { classes: info.classes, size: info.size, layers };
}

/** Runs the network on one square and returns a probability per class. */
export function classify(model: Model, square: Float32Array): Float32Array {
  let x = square, n = model.size, channels = 1;
  model.layers.forEach(({ name, shape, weights }, index) => {
    if (name === "conv") {
      const [outs, ins] = shape;
      const bias = model.layers[index + 1].weights;
      const w = n + 2; // padded with zeros so the output keeps its size
      const padded = new Float32Array(ins * w * w);
      for (let i = 0; i < ins; i++)
        for (let y = 0; y < n; y++) padded.set(x.subarray((i * n + y) * n, (i * n + y + 1) * n), (i * w + y + 1) * w + 1);
      const out = new Float32Array(outs * n * n);
      for (let o = 0; o < outs; o++) {
        const to = o * n * n;
        for (let i = 0; i < ins; i++) {
          const k = (o * ins + i) * 9;
          const a = weights[k], b = weights[k + 1], c = weights[k + 2], d = weights[k + 3], e = weights[k + 4];
          const f = weights[k + 5], g = weights[k + 6], h = weights[k + 7], j = weights[k + 8];
          for (let y = 0; y < n; y++) {
            let p = (i * w + y) * w, q = p + w, r = q + w, t = to + y * n;
            for (let end = t + n; t < end; t++, p++, q++, r++)
              out[t] +=
                a * padded[p] + b * padded[p + 1] + c * padded[p + 2] +
                d * padded[q] + e * padded[q + 1] + f * padded[q + 2] +
                g * padded[r] + h * padded[r + 1] + j * padded[r + 2];
          }
        }
        for (let t = to; t < to + n * n; t++) out[t] = Math.max(0, out[t] + bias[o]);
      }
      x = out;
      channels = outs;
    } else if (name === "pool") {
      const half = n / 2;
      const out = new Float32Array(channels * half * half);
      for (let i = 0; i < channels; i++)
        for (let y = 0; y < half; y++)
          for (let z = 0; z < half; z++) {
            const p = (i * n + 2 * y) * n + 2 * z;
            out[(i * half + y) * half + z] = Math.max(x[p], x[p + 1], x[p + n], x[p + n + 1]);
          }
      x = out;
      n = half;
    } else if (name === "dense") {
      const [outs, ins] = shape;
      const bias = model.layers[index + 1].weights;
      const last = index + 2 === model.layers.length;
      const out = new Float32Array(outs);
      for (let o = 0; o < outs; o++) {
        let sum = bias[o];
        for (let i = 0; i < ins; i++) sum += weights[o * ins + i] * x[i];
        out[o] = last ? sum : Math.max(0, sum);
      }
      x = out;
    }
  });
  const top = Math.max(...x);
  const exp = x.map((v) => Math.exp(v - top));
  const sum = exp.reduce((a, b) => a + b);
  return exp.map((v) => v / sum);
}

/** Reads all 64 squares, in picture order from the top left. */
export function readSquares(model: Model, g: Gray, f: Frame): SquareReading[] {
  const area = model.size ** 2;
  const cells = cutSquares(g, f, model.size);
  return Array.from({ length: 64 }, (_, q) => {
    const p = classify(model, cells.subarray(q * area, (q + 1) * area));
    const best = p.indexOf(Math.max(...p));
    const c = model.classes[best];
    return { piece: c === "." ? null : (c === c.toUpperCase() ? "w" : "b") + c.toUpperCase(), confidence: p[best] };
  });
}

/** The square at a picture position, given which side is at the bottom. */
export const squareAt = (q: number, blackBelow: boolean) => {
  const n = blackBelow ? 63 - q : q;
  return "abcdefgh"[n % 8] + (8 - Math.floor(n / 8));
};

/** Guesses that Black is at the bottom when Black's pieces sit lower than White's. */
export function blackIsBelow(squares: SquareReading[]): boolean {
  const height = (color: string) => {
    const rows = squares.flatMap((s, q) => (s.piece?.[0] === color ? [Math.floor(q / 8)] : []));
    return rows.length ? rows.reduce((a, b) => a + b) / rows.length : 3.5;
  };
  return height("b") > height("w") + 0.5;
}

/** Averages each pixel with its neighbors, two to each side. The outer two rows and columns stay as they are. */
function soften(data: Float32Array, width: number, height: number): Float32Array {
  const across = data.slice();
  for (let y = 0; y < height; y++)
    for (let x = 2, i = y * width + 2; x < width - 2; x++, i++)
      across[i] = (data[i - 2] + data[i - 1] + data[i] + data[i + 1] + data[i + 2]) / 5;
  const out = across.slice();
  for (let i = 2 * width; i < (height - 2) * width; i++)
    out[i] = (across[i - 2 * width] + across[i - width] + across[i] + across[i + width] + across[i + 2 * width]) / 5;
  return out;
}

/**
 * How many degrees (up to 12, clockwise) a picture is turned, judged by its strongest straight edges:
 * the lines of a board all point the same two ways. 0 when it's straight already or there's no clear answer.
 */
export function tiltOf(gray: Gray): number {
  const { width, height } = gray;
  // On very sharp edges the slope at a single pixel is too coarse to tell small angles apart.
  const data = soften(soften(gray.data, width, height), width, height);
  const PER_DEGREE = 5;
  const bins = new Float64Array(90 * PER_DEGREE);
  let total = 0;
  for (let y = 2; y < height - 2; y += 2)
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      const [nw, n, ne] = [data[i - width - 1], data[i - width], data[i - width + 1]];
      const [sw, s, se] = [data[i + width - 1], data[i + width], data[i + width + 1]];
      const gx = ne + 2 * data[i + 1] + se - nw - 2 * data[i - 1] - sw;
      const gy = sw + 2 * s + se - nw - 2 * n - ne;
      const strength = Math.abs(gx) + Math.abs(gy);
      if (strength < 0.2) continue;
      const degrees = ((Math.atan2(gy, gx) * 180) / Math.PI + 360) % 90;
      bins[Math.floor(degrees * PER_DEGREE) % bins.length] += strength;
      total += strength;
    }
  const at = (i: number) => bins[(i + bins.length) % bins.length];
  // Sums a window of one degree to each side, so that noise doesn't decide.
  const around = (i: number) => {
    let sum = 0;
    for (let k = -PER_DEGREE; k <= PER_DEGREE; k++) sum += at(i + k);
    return sum;
  };
  let peak = 0;
  for (let i = -12 * PER_DEGREE; i <= 12 * PER_DEGREE; i++) if (around(i) > around(peak)) peak = i;
  const sum = around(peak);
  if (!total || sum < total * 0.12) return 0;
  let offset = 0;
  for (let k = -PER_DEGREE; k <= PER_DEGREE; k++) offset += k * at(peak + k);
  const degrees = (peak + offset / sum + 0.5) / PER_DEGREE;
  return Math.abs(degrees) < 0.5 ? 0 : degrees;
}
