import { expect, it, vi } from "vitest";
import { Engine, engineFile, formatScore, parseInfo, whiteShare, type Search } from "../src/engine";

const setup = () => {
  const sent: string[] = [];
  const port = { postMessage: (m: string) => sent.push(m), terminate() {}, onmessage: null as any, onerror: null as any };
  const engine = new Engine(port as never);
  return { engine, sent, say: (data: string) => port.onmessage({ data }) };
};
const search = (startFen: string, extra: Partial<Search> = {}): Search => ({
  startFen, uciMoves: [], whiteToMove: true, lines: 1, go: "depth 1", ...extra,
});

it("reports scores from White's side", () => {
  const text = "info depth 12 seldepth 20 multipv 2 score cp 35 nodes 1 nps 1 time 1 pv d2c1 e1c1";
  expect(parseInfo(text, false)).toEqual({ rank: 2, depth: 12, cp: -35, pv: ["d2c1", "e1c1"] });
  expect(formatScore(parseInfo(text, true)!)).toBe("+0.35");
  const mate = parseInfo("info depth 5 score mate 2 pv a1a8", false)!;
  expect(formatScore(mate)).toBe("-M2");
  expect(whiteShare(mate)).toBe(0);
  expect(parseInfo("info depth 5 score cp 2 lowerbound pv a1a8", true)).toBeNull();
});

it("never gives an old search's answer to a new one", () => {
  const { engine, sent, say } = setup();
  const first = vi.fn(), second = vi.fn();
  engine.search(search("A", { onBest: first }));
  expect(sent).toEqual(["uci"]);
  say("uciok");
  expect(sent).toContain("position fen A");
  engine.search(search("B", { onBest: second }));
  expect(sent.at(-1)).toBe("stop");
  say("bestmove a1a2");
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
  expect(sent).toContain("position fen B");
  say("bestmove b1b2 ponder c1c2");
  expect(second).toHaveBeenCalledWith("b1b2");
});

it("stays quiet after being cancelled", () => {
  const { engine, say } = setup();
  const best = vi.fn();
  say("uciok");
  engine.search(search("A", { onBest: best }));
  engine.cancel();
  say("bestmove a1a2");
  expect(best).not.toHaveBeenCalled();
});

it("uses the plain JavaScript engine only where the normal one can't run", () => {
  expect(engineFile()).toBe("stockfish-19-lite-single.js");
  expect(engineFile({ validate: () => false })).toBe("stockfish-19-asm.js");
});
