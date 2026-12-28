import { describe, expect, it } from "vitest";
import {
  DEFAULT_POSITION, cutAt, datedFileName, toNamedPgn, fenToPlacement, findGames, isPromotion, newGame, numberMoves, outcomeText, parseGame,
  placementToFen, playMove, positionProblem, pvToSan, replay, splitPgn, toPgn,
} from "../src/chess";

const SAMPLE = "r5rk/1R3p1p/4p3/2Np1p2/p1nP4/P1P3PP/3q1PK1/1Q2R3 w - - 0 1";

describe("positions", () => {
  it("round-trips the sample diagram", () => {
    const p = fenToPlacement(SAMPLE);
    expect(p).toMatchObject({ g2: "wK", h8: "bK", b1: "wQ", d2: "bQ", c5: "wN", c4: "bN" });
    expect(Object.keys(p)).toHaveLength(22);
    expect(placementToFen(p, "w", "KQkq")).toBe(SAMPLE);
    expect(positionProblem(SAMPLE)).toBeNull();
  });
  it("explains impossible positions", () => {
    expect(positionProblem("8/8/8/8/8/8/8/4K3 w - - 0 1")).toBe("Black needs a king.");
    expect(positionProblem("4k3/8/8/8/8/8/8/3KK3 w - - 0 1")).toMatch(/White has 2 kings/);
    expect(positionProblem("4k2P/8/8/8/8/8/8/4K3 w - - 0 1")).toMatch(/first or last rank/);
    expect(positionProblem("4k3/8/8/8/8/8/4R3/4K3 w - - 0 1")).toMatch(/Black's king is in check/);
    expect(positionProblem("8/8/8/8/8/8/4k3/4K3 w - - 0 1")).toMatch(/in check/);
  });
});

describe("moves", () => {
  it("replaces later moves only when the move differs", () => {
    const { game } = parseGame("1. e4 e5 2. Nf3");
    expect(playMove(game, 0, "e4")).toMatchObject({ ply: 1, replaced: false, game });
    expect(playMove(game, 1, "c5")).toMatchObject({ ply: 2, replaced: true, game: { moves: ["e4", "c5"] } });
    expect(playMove(game, 0, "e5")).toBeNull();
  });
  it("detects promotion and game endings", () => {
    const c = replay(newGame("7k/P7/8/8/8/8/8/K7 w - - 0 1"));
    expect(isPromotion(c, "a7", "a8")).toBe(true);
    expect(isPromotion(c, "a1", "b1")).toBe(false);
    expect(outcomeText(replay(parseGame("1. f3 e5 2. g4 Qh4#").game))).toBe("Checkmate. Black wins.");
    expect(outcomeText(replay(parseGame("1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8").game))).toMatch(/repetition/);
  });
  it("formats engine lines", () => {
    const sans = pvToSan(SAMPLE, ["b1c1", "d2c1", "e1c1"]);
    expect(numberMoves(SAMPLE, sans)).toBe("1. Qc1 Qxc1 2. Rxc1");
    expect(numberMoves(SAMPLE.replace(" w ", " b "), ["Qxc3", "Rxf7"])).toBe("1... Qxc3 2. Rxf7");
  });
});

describe("FEN and PGN", () => {
  it("reads FENs, including short ones and impossible castling", () => {
    expect(parseGame(SAMPLE).game.startFen).toBe(SAMPLE);
    expect(parseGame(SAMPLE.split(" ")[0])).toMatchObject({ game: { startFen: SAMPLE }, note: expect.stringContaining("White") });
    expect(parseGame(SAMPLE.replace("w - -", "w KQ -")).game.startFen).toBe(SAMPLE);
  });
  it("saves and reopens a game from a set-up position", () => {
    const played = playMove(newGame(SAMPLE), 0, "Qc1")!.game;
    const pgn = toPgn(played);
    expect(pgn).toContain(`[FEN "${SAMPLE}"]`);
    expect(pgn).toContain("1. Qc1");
    expect(parseGame(pgn).game).toMatchObject({ startFen: SAMPLE, moves: ["Qc1"] });
  });
  it("keeps headers, and drops an old result once moves change", () => {
    const { game } = parseGame('[White "Ann"]\n[Black "Bo"]\n[Result "1-0"]\n\n1. e4 {good} e5 (1... c5) 2. Nf3 1-0');
    expect(game).toMatchObject({ startFen: DEFAULT_POSITION, moves: ["e4", "e5", "Nf3"] });
    expect(toPgn(game)).toContain('[Result "1-0"]');
    const changed = toPgn(playMove(game, 3, "Nc6")!.game);
    expect(changed).toContain('[White "Ann"]');
    expect(changed).toContain('[Result "*"]');
  });
  it("opens the first of several games and rejects junk", () => {
    const two = '[Event "A"]\n\n1. e4 *\n\n[Event "B"]\n\n1. d4 *';
    expect(parseGame(two)).toMatchObject({ game: { moves: ["e4"] } });
    expect(() => parseGame("hello there")).toThrow();
    expect(() => parseGame("  ")).toThrow();
    expect(() => parseGame("1. e4 e5 2. Ke3")).toThrow();
  });
  it("reads the main moves when side notes are unusual", () => {
    const { game } = parseGame('[White "Ann"]\n\n% note\n1. e4 {a (b} e5 (1... -- 2. d4 (2. c4)) 2. Nf3 ; end (\nNc6 1-0');
    expect(game).toMatchObject({ moves: ["e4", "e5", "Nf3", "Nc6"], headers: { White: "Ann" } });
  });
  it("splits a file into games and names them", () => {
    const file = '\uFEFF[Event "Club"]\r\n[White "Ann"]\r\n[Black "Bo \\"B\\" Lee"]\r\n[Date "2024.05.01"]\r\n[Result "1-0"]\r\n\r\n1. e4 {see\r\n[White "not a tag"]\r\n[%clk 1:00]} e5 1-0\r\n\r\n' +
      '[White "Cy"]\n[Black "?"]\n[Date "????.??.??"]\n\n1. d4 *\n[Event "Study"]\n[White "?"]\n\n1. c4 *\n\n1. b3 *';
    const entries = splitPgn(file);
    expect(entries.map((e) => [e.title, e.detail])).toEqual([
      ['Ann – Bo "B" Lee', "1-0 · Club · 2024"],
      ["Cy – ?", ""],
      ["Study", ""],
    ]);
    expect(parseGame(entries[0].text).game.moves).toEqual(["e4", "e5"]);
    expect(parseGame(entries[1].text).game.moves).toEqual(["d4"]);
    expect(splitPgn("1. e4 e5")).toHaveLength(1);
    const puzzle = '[Event "0749 51610"]\n[White "solver"]\n[Black "?"]\n[Result "*"]\n\n1. e4 *';
    expect(splitPgn(puzzle)[0]).toMatchObject({ title: "0749 51610", detail: "" });
    // Saving the texts and splitting them again, as a reload does, gives the same games.
    expect(splitPgn(entries.map((e) => e.text).join("\n\n"))).toEqual(entries);
  });
  it("finds games by the start of words", () => {
    const names = ["0485 970749", "0749 51610", "Vachier-Lagrave – Müller", "0749 88"];
    const entries = names.map((title) => ({ text: "", title, detail: "" }));
    expect(findGames(entries, "0749", 0, 10)).toEqual({ shown: [1, 3], more: false });
    expect(findGames(entries, "0749", 0, 1)).toEqual({ shown: [1], more: true });
    expect(findGames(entries, "müll lagr", 0, 10).shown).toEqual([2]);
    expect(findGames(entries, " ", 3, 2)).toEqual({ shown: [2, 3], more: true });
    expect(findGames(entries, "", 0, 10)).toEqual({ shown: [0, 1, 2, 3], more: false });
  });
  it("names games kept in the person's own files and reads them all back", () => {
    const day = new Date(2026, 11, 5);
    const position = "6k1/5ppp/8/8/8/8/5PPP/3RR1K1 w - - 0 1";
    const first = toNamedPgn({ startFen: position, moves: ["Rd8#"], headers: {} }, "myTactics 1", day);
    const { game } = parseGame('[Event "Club"]\n[White "Ann"]\n\n1. e4 e5 *');
    const second = toNamedPgn(game, "myTactics 2", day);
    const entries = splitPgn([first, second].join("\n\n"));
    expect(entries.map((e) => [e.title, e.detail])).toEqual([["myTactics 1", "1-0 · 2026"], ["Ann – ?", "Club"]]);
    expect(first).toContain('[Date "2026.12.05"]');
    expect(parseGame(entries[0].text).game).toMatchObject({ startFen: position, moves: ["Rd8#"] });
    expect(parseGame(entries[1].text).game.moves).toEqual(["e4", "e5"]);
  });
  it("dates the files it saves", () => {
    expect(datedFileName("Tactics", new Date(2026, 0, 5))).toBe("Tactics-2026-01-05.pgn");
  });
  it("cuts a game short to play on from there", () => {
    const { game } = parseGame('[White "Ann"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 1-0');
    expect(cutAt(game, 1)).toMatchObject({ moves: ["e4"], headers: { White: "Ann" } });
    expect(cutAt(game, 1).headers.Result).toBeUndefined();
    expect(cutAt(game, 3)).toBe(game);
  });
});
