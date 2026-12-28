import { Chess, DEFAULT_POSITION, validateFen, type Color, type Square } from "chess.js";

export { DEFAULT_POSITION };

/** Square name to piece code, e.g. { e1: "wK" }. May be an illegal position while editing. */
export type Placement = Record<string, string>;

/** One line of moves from a starting position. */
export interface Game {
  startFen: string;
  moves: string[];
  headers: Record<string, string>;
}

export const newGame = (startFen = DEFAULT_POSITION): Game => ({ startFen, moves: [], headers: {} });

const FILES = "abcdefgh";
const FEN_LIKE = /^[1-8pnbrqkPNBRQK]+(\/[1-8pnbrqkPNBRQK]+){7}(\s|$)/;

export function fenToPlacement(fen: string): Placement {
  const placement: Placement = {};
  fen.split(" ")[0].split("/").forEach((row, r) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) file += Number(ch);
      else placement[FILES[file++] + (8 - r)] = (ch === ch.toUpperCase() ? "w" : "b") + ch.toUpperCase();
    }
  });
  return placement;
}

/** Castling rights that the king and rook squares still allow. */
export function possibleCastling(p: Placement): string {
  let rights = "";
  if (p.e1 === "wK" && p.h1 === "wR") rights += "K";
  if (p.e1 === "wK" && p.a1 === "wR") rights += "Q";
  if (p.e8 === "bK" && p.h8 === "bR") rights += "k";
  if (p.e8 === "bK" && p.a8 === "bR") rights += "q";
  return rights;
}

export function placementToFen(p: Placement, turn: Color, castling: string): string {
  const rows: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = "";
    let empty = 0;
    for (const file of FILES) {
      const piece = p[file + rank];
      if (!piece) {
        empty++;
        continue;
      }
      if (empty) row += empty;
      empty = 0;
      row += piece[0] === "w" ? piece[1] : piece[1].toLowerCase();
    }
    rows.push(row + (empty || ""));
  }
  const allowed = possibleCastling(p);
  const rights = [..."KQkq"].filter((c) => castling.includes(c) && allowed.includes(c)).join("") || "-";
  return `${rows.join("/")} ${turn} ${rights} - 0 1`;
}

/** Explains why a position can't be played, or returns null if it can. */
export function positionProblem(fen: string): string | null {
  const pieces = Object.values(fenToPlacement(fen));
  const count = (code: string) => pieces.filter((p) => p.startsWith(code)).length;
  for (const [color, name] of [["w", "White"], ["b", "Black"]]) {
    const kings = count(`${color}K`);
    if (kings !== 1) return kings ? `${name} has ${kings} kings. Leave only one.` : `${name} needs a king.`;
    if (count(`${color}P`) > 8) return `${name} has more than 8 pawns.`;
    if (count(color) > 16) return `${name} has more than 16 pieces.`;
  }
  const rows = fen.split(" ")[0].split("/");
  if (/p/i.test(rows[0] + rows[7])) return "Pawns can't be on the first or last rank.";
  const valid = validateFen(fen);
  if (!valid.ok) return valid.error ?? "This position isn't valid.";
  const chess = new Chess(fen);
  const waiting: Color = chess.turn() === "w" ? "b" : "w";
  const [king] = chess.findPiece({ type: "k", color: waiting });
  if (chess.isAttacked(king, chess.turn())) {
    const [side, mover] = waiting === "w" ? ["White", "Black"] : ["Black", "White"];
    return `${side}'s king is in check, so it can't be ${mover}'s turn.`;
  }
  return null;
}

/** Board position after the first `ply` moves. */
export function replay(game: Game, ply = game.moves.length): Chess {
  const chess = new Chess(game.startFen);
  for (const san of game.moves.slice(0, ply)) chess.move(san);
  return chess;
}

export function resultOf(chess: Chess): string {
  if (chess.isCheckmate()) return chess.turn() === "w" ? "0-1" : "1-0";
  return chess.isGameOver() ? "1/2-1/2" : "*";
}

export function outcomeText(chess: Chess): string | null {
  if (chess.isCheckmate()) return `Checkmate. ${chess.turn() === "w" ? "Black" : "White"} wins.`;
  if (chess.isStalemate()) return "Draw by stalemate.";
  if (chess.isInsufficientMaterial()) return "Draw: not enough pieces to checkmate.";
  if (chess.isThreefoldRepetition()) return "Draw by threefold repetition.";
  if (chess.isDraw()) return "Draw by the fifty-move rule.";
  return null;
}

/**
 * Plays a move at `ply`. Repeating the move already there keeps the later moves;
 * a different one replaces them. Returns null when the move is illegal.
 */
export function playMove(
  game: Game,
  ply: number,
  move: string | { from: string; to: string; promotion?: string },
): { game: Game; ply: number; replaced: boolean } | null {
  const chess = replay(game, ply);
  let san: string;
  try {
    san = chess.move(move).san;
  } catch {
    return null;
  }
  if (game.moves[ply] === san) return { game, ply: ply + 1, replaced: false };
  // An imported result no longer describes the game once its moves change.
  const { Result: _result, ...headers } = game.headers;
  return {
    game: { ...game, headers, moves: [...game.moves.slice(0, ply), san] },
    ply: ply + 1,
    replaced: ply < game.moves.length,
  };
}

export function toPgn(game: Game): string {
  const chess = replay(game);
  for (const [key, value] of Object.entries(game.headers)) chess.setHeader(key, value);
  const result = resultOf(chess);
  chess.setHeader("Result", result !== "*" ? result : (game.headers.Result ?? "*"));
  return chess.pgn();
}

const dayText = (date: Date, separator: string) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, "0")).join(separator);

/** "Tactics-2026-12-28.pgn": the date keeps a new copy from replacing an older one. */
export const datedFileName = (name: string, date: Date) => `${name}-${dayText(date, "-")}.pgn`;

/** The PGN to keep in one of the person's own files. A game without a name gets `name` and `date`. */
export function toNamedPgn(game: Game, name: string, date: Date): string {
  const known = (key: string) => /[^?.\-*\s]/.test(game.headers[key] ?? "");
  if (["Event", "White", "Black"].some(known)) return toPgn(game);
  return toPgn({ ...game, headers: { ...game.headers, Event: name, Date: dayText(date, ".") } });
}

/** The game up to `ply`, to be continued differently from there. */
export function cutAt(game: Game, ply: number): Game {
  if (ply >= game.moves.length) return game;
  const { Result: _result, ...headers } = game.headers;
  return { ...game, headers, moves: game.moves.slice(0, ply) };
}

/** One game of a PGN file, not read in full until it's opened. */
export interface PgnEntry {
  text: string;
  /** The players, or the event when the players aren't named. */
  title: string;
  /** Result, event and year, as far as they're known. */
  detail: string;
}

/** Splits a PGN file into its games. A game starts at the first tag after the previous game's moves. */
export function splitPgn(input: string): PgnEntry[] {
  const games: string[][] = [[]];
  let movesSeen = false;
  let eventSeen = false;
  let inComment = false;
  for (const line of input.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
    const tag = inComment ? null : /^\s*\[(\w+)\s+"/.exec(line)?.[1];
    if (tag) {
      if (movesSeen || (tag === "Event" && eventSeen)) {
        games.push([]);
        movesSeen = eventSeen = false;
      }
      if (tag === "Event") eventSeen = true;
    } else {
      if (line.trim()) movesSeen = true;
      const opened = line.lastIndexOf("{"), closed = line.lastIndexOf("}");
      if (opened !== closed) inComment = opened > closed;
    }
    games[games.length - 1].push(line);
  }
  return games.map((lines, i) => {
    const text = lines.join("\n").trim();
    const tag = (name: string) => {
      const value = new RegExp(`^\\s*\\[${name}\\s+"((?:\\\\.|[^"\\\\])*)"`, "m").exec(text)?.[1].replace(/\\(.)/g, "$1").trim();
      return value && !/^[?.\-*\s]+$/.test(value) ? value : "";
    };
    // Puzzle files put "solver" where a player's name would go.
    const players = [tag("White"), tag("Black")].map((name) => (/^solver$/i.test(name) ? "" : name));
    const event = tag("Event");
    const title = players.some(Boolean) ? players.map((p) => p || "?").join(" – ") : event || `Game ${i + 1}`;
    const year = /^\d{4}/.exec(tag("Date"))?.[0] ?? "";
    const detail = [tag("Result"), title === event ? "" : event, year].filter(Boolean).join(" · ");
    return { text, title, detail };
  });
}

/**
 * Which games to list: those around `index`, or the first ones with every searched word.
 * A word has to match from its start, so "0749" doesn't bring up "970749".
 */
export function findGames(entries: PgnEntry[], query: string, index: number, limit: number): { shown: number[]; more: boolean } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    const from = Math.max(0, Math.min(index - Math.floor(limit / 2), entries.length - limit));
    const length = Math.min(limit, entries.length);
    return { shown: Array.from({ length }, (_, i) => from + i), more: entries.length > limit };
  }
  const startsWord = (text: string, word: string) => {
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1))
      if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) return true;
    return false;
  };
  const shown: number[] = [];
  for (let i = 0; i < entries.length; i++) {
    const text = `${i + 1} ${entries[i].title} ${entries[i].detail}`.toLowerCase();
    if (!words.every((w) => startsWord(text, w))) continue;
    if (shown.length === limit) return { shown, more: true };
    shown.push(i);
  }
  return { shown, more: false };
}

/** Leaves only the tags and main moves of a game, dropping what the PGN reader may stumble over. */
function plainPgn(text: string): string {
  const tags: string[] = [];
  const rest: string[] = [];
  for (const line of text.split("\n")) {
    if (!rest.length && /^\s*\[\w+\s+"/.test(line)) tags.push(line.replace(/\\"/g, "'"));
    else if (line.trim() && !line.startsWith("%")) rest.push(line);
  }
  let depth = 0;
  const moves = rest
    .join("\n")
    .replace(/\{[^}]*\}|;[^\n]*/g, " ")
    .replace(/[()]|[^()]+/g, (part) => {
      if (part === "(") depth++;
      else if (part === ")") depth = Math.max(0, depth - 1);
      else if (!depth) return part;
      return " ";
    });
  return `${tags.join("\n")}\n\n${moves.trim()}`;
}

/** Reads a FEN or a PGN; of several games, the first. Throws an Error with a readable message. */
export function parseGame(input: string): { game: Game; note?: string } {
  const text = input.replace(/^\uFEFF/, "").trim();
  if (!text) throw new Error("Paste a FEN or PGN first.");
  if (FEN_LIKE.test(text)) {
    const given = text.split(/\s+/).slice(0, 6);
    const fields = [...given, ...["", "w", "-", "-", "0", "1"].slice(given.length)];
    // Rebuild the castling field so that impossible rights don't reject the whole position.
    const allowed = possibleCastling(fenToPlacement(fields[0]));
    fields[2] = [...fields[2]].filter((c) => allowed.includes(c)).join("") || "-";
    const fen = fields.join(" ");
    const problem = positionProblem(fen);
    if (problem) throw new Error(problem);
    return {
      game: newGame(new Chess(fen).fen()),
      note: given.length === 1 ? "The FEN didn't say whose turn it is, so White is to move." : undefined,
    };
  }
  const first = splitPgn(text)[0].text;
  let chess = new Chess();
  try {
    chess.loadPgn(first);
  } catch (e) {
    chess = new Chess();
    try {
      chess.loadPgn(plainPgn(first));
    } catch {
      throw new Error(`Couldn't read this as a FEN or PGN. ${e instanceof Error ? e.message : ""}`.trim());
    }
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(chess.getHeaders())) if (value) headers[key] = value;
  const { FEN, SetUp: _setup, ...rest } = headers;
  const moves = chess.history();
  if (!moves.length && !FEN) throw new Error("Couldn't find any moves or a position in this text.");
  if (FEN) {
    const problem = positionProblem(FEN);
    if (problem) throw new Error(problem);
  }
  return { game: { startFen: FEN ?? DEFAULT_POSITION, moves, headers: rest } };
}

/** Turns engine moves such as "b1c1" into "Qc1". */
export function pvToSan(fen: string, pv: string[], max = 10): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, max)) {
    try {
      out.push(chess.move(uci).san);
    } catch {
      break;
    }
  }
  return out;
}

/** "1. Qc1 Qxc1 2. Rxc1" style text, starting from the given position. */
export function numberMoves(fen: string, sans: string[]): string {
  const [, turn, , , , full] = fen.split(" ");
  let number = Number(full) || 1;
  let white = turn === "w";
  return sans
    .map((san, i) => {
      const prefix = white ? `${number}. ` : i === 0 ? `${number}... ` : "";
      if (!white) number++;
      white = !white;
      return prefix + san;
    })
    .join(" ");
}

export function legalTargets(chess: Chess, from: string): string[] {
  return chess.moves({ square: from as Square, verbose: true }).map((m) => m.to);
}

export function isPromotion(chess: Chess, from: string, to: string): boolean {
  return chess.moves({ square: from as Square, verbose: true }).some((m) => m.to === to && !!m.promotion);
}
