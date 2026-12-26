import { existsSync, readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { placementToFen, type Placement } from "../src/chess";
import { blackIsBelow, decodeModel, findBoard, readSquares, squareAt, tiltOf, toGray, type Frame, type Gray } from "../src/reader";

const picture = (name: string): Gray => {
  const png = PNG.sync.read(readFileSync(`tests/fixtures/${name}`));
  return toGray(png.data, png.width, png.height);
};
const closeTo = (found: Frame | null, want: Frame, within: number) => {
  expect(found).not.toBeNull();
  for (const k of ["x", "y", "w", "h"] as const) expect(Math.abs(found![k] - want[k]), k).toBeLessThanOrEqual(within);
};
/** An empty board on a grey page. */
const drawn = (width: number, height: number, f: Frame, light = 0.9, dark = 0.6): Gray => {
  const data = new Float32Array(width * height).fill(0.95);
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const odd = (Math.floor((x * 8) / f.w) + Math.floor((y * 8) / f.h)) % 2;
      data[(f.y + y) * width + f.x + x] = odd ? dark : light;
    }
  return { data, width, height };
};

describe("finding the board", () => {
  it("handles different sizes, places and faint colors", () => {
    for (const [w, h, f, light, dark] of [
      [900, 600, { x: 37, y: 80, w: 400, h: 400 }, 0.9, 0.6],
      [500, 900, { x: 0, y: 211, w: 500, h: 500 }, 0.8, 0.45],
      [640, 640, { x: 0, y: 0, w: 640, h: 640 }, 0.95, 0.85],
    ] as const) closeTo(findBoard(drawn(w, h, f, light, dark)), f, 4);
  });
  it("reports when there is no board", () => {
    expect(findBoard({ data: new Float32Array(300 * 300).fill(0.7), width: 300, height: 300 })).toBeNull();
  });
  it("finds the grid inside a book diagram's double border", () => {
    closeTo(findBoard(picture("woodcut-diagram.png")), { x: 83, y: 42, w: 653, h: 654 }, 6);
  });
});

it("tells how crooked a picture is, and leaves straight ones alone", () => {
  for (const name of ["sparse-endgame.png", "warm-start.png", "woodcut-diagram.png", "wooden-board.png"])
    expect(tiltOf(picture(name)), name).toBe(0);
  for (const degrees of [-9, -3, 1, 2, 5]) {
    const size = 500, a = (degrees * Math.PI) / 180;
    const light = (x: number, y: number) => {
      const dx = x - size / 2, dy = y - size / 2;
      const u = Math.floor((dx * Math.cos(a) + dy * Math.sin(a) + 160) / 40);
      const v = Math.floor((dy * Math.cos(a) - dx * Math.sin(a) + 160) / 40);
      return u < 0 || u > 7 || v < 0 || v > 7 ? 0.95 : (u + v) % 2 ? 0.3 : 0.85;
    };
    // Each pixel averages 8 x 8 points, for smooth edges as in a photo.
    const data = Float32Array.from({ length: size * size }, (_, i) => {
      let sum = 0;
      for (let k = 0; k < 64; k++) sum += light((i % size) + (k % 8) / 8, Math.floor(i / size) + Math.floor(k / 8) / 8);
      return sum / 64;
    });
    // The app itself counts less than half a degree as straight.
        expect(Math.abs(tiltOf({ data, width: size, height: size }) - degrees), String(degrees)).toBeLessThan(0.5);
  }
});
it("names squares from either side", () => {
  expect([squareAt(0, false), squareAt(63, false), squareAt(0, true), squareAt(63, true)]).toEqual(["a8", "h1", "h1", "a8"]);
  const row = (q: number, piece: string) => ({ q, piece });
  const board = (...p: { q: number; piece: string }[]) =>
    Array.from({ length: 64 }, (_, q) => ({ piece: p.find((x) => x.q === q)?.piece ?? null, confidence: 1 }));
  expect(blackIsBelow(board(row(4, "bK"), row(60, "wK")))).toBe(false);
  expect(blackIsBelow(board(row(4, "wK"), row(60, "bK")))).toBe(true);
});

describe.skipIf(!existsSync("public/model/pieces.bin"))("reading pieces", () => {
  it.each([
    ["woodcut-diagram.png", "r5rk/1R3p1p/4p3/2Np1p2/p1nP4/P1P3PP/3q1PK1/1Q2R3"],
    ["warm-start.png", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR"],
    ["wooden-board.png", "rn1qkbnr/pp3ppp/2p5/4p3/2B1P1b1/5N2/PPPP2PP/RNBQK2R"],
    // Few pieces and outline-only white ones: contrast adjustment once erased them.
    ["sparse-endgame.png", "r3k3/8/8/8/8/3P4/8/4K3"],
  ])("reads %s", (name, fen) => {
    const bytes = readFileSync("public/model/pieces.bin");
    const model = decodeModel(
      JSON.parse(readFileSync("public/model/pieces.json", "utf8")),
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
    const g = picture(name);
    const squares = readSquares(model, g, findBoard(g)!);
    const placement: Placement = {};
    squares.forEach((s, q) => s.piece && (placement[squareAt(q, false)] = s.piece));
    expect(placementToFen(placement, "w", "")).toBe(`${fen} w - - 0 1`);
    expect(blackIsBelow(squares)).toBe(false);
  });
});
