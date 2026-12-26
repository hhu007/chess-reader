import type { Color } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Board } from "./Board";
import {
  fenToPlacement,
  isPromotion,
  legalTargets,
  newGame,
  numberMoves,
  outcomeText,
  parseGame,
  playMove,
  pvToSan,
  replay,
  splitPgn,
  toPgn,
  type Game,
  type PgnEntry,
} from "./chess";
import { Editor } from "./Editor";
import { GameBrowser } from "./GameBrowser";
import { PictureImport } from "./PictureImport";
import { createEngine, formatScore, whiteShare, type Engine, type Line } from "./engine";
import { pieceName, pieceSets, type PieceSet } from "./pieces";

const SAVE_KEY = "chess-reader-2";
const FILE_KEY = "chess-reader-pgn";
/** The app used to open on this diagram, saved under the old key even if nobody touched it. */
const OLD_KEY = "chess-reader";
const OLD_DEFAULT = "r5rk/1R3p1p/4p3/2Np1p2/p1nP4/P1P3PP/3q1PK1/1Q2R3 w - - 0 1";
const LEVELS = [
  { label: "Club player (1320)", elo: 1320 },
  { label: "Strong club (1700)", elo: 1700 },
  { label: "Expert (2100)", elo: 2100 },
  { label: "Master (2500)", elo: 2500 },
  { label: "Full strength", elo: undefined },
];

/** The PGN file being browsed, if it holds several games. `opened` is the current game's moves as they are in the file. */
type GameFile = { entries: PgnEntry[]; index: number; opened: string };
type State = { game: Game; ply: number; file: GameFile | null };
type Mode = "analyze" | "play" | "edit";

function loadSaved(): State {
  try {
    const current = localStorage.getItem(SAVE_KEY);
    const saved: { game: Game; ply: number; file?: Omit<GameFile, "entries"> | null } = JSON.parse(current ?? localStorage.getItem(OLD_KEY) ?? "");
    replay(saved.game);
    if (!current && saved.game.startFen === OLD_DEFAULT && !saved.game.moves.length) throw new Error("untouched");
    const entries = saved.file ? splitPgn(localStorage.getItem(FILE_KEY) ?? "") : [];
    return {
      game: saved.game,
      ply: Math.min(Math.max(0, saved.ply), saved.game.moves.length),
      file: saved.file && entries[saved.file.index] && entries.length > 1 ? { ...saved.file, entries } : null,
    };
  } catch {
    return { game: newGame(), ply: 0, file: null };
  }
}

/** Whether Black moves first, so the board is shown from Black's side. */
const blackFirst = (game: Game) => game.startFen.split(" ")[1] === "b";

/** Many older PGN files aren't UTF-8, which would garble names with accents. */
function decodeText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function App() {
  const [now, setState] = useState<State>(loadSaved);
  const { game, ply, file } = now;
  const [mode, setMode] = useState<Mode>("analyze");
  const [flipped, setFlipped] = useState(() => blackFirst(game));
  const [pieceSet, setPieceSet] = useState<PieceSet>("staunton");
  const [human, setHuman] = useState<Color>("w");
  const [level, setLevel] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: State } | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<{ fen: string; lines: Line[] }>({ fen: "", lines: [] });
  // Off until asked for, and again for each new position, so people can think first.
  const [hints, setHints] = useState(false);
  const [picture, setPicture] = useState<Blob | null>(null);

  const chess = useMemo(() => replay(game, ply), [game, ply]);
  const fen = chess.fen();
  const outcome = outcomeText(chess);
  const history = chess.history({ verbose: true });
  const last = history.at(-1);
  const atEnd = ply === game.moves.length;
  const engineToMove = mode === "play" && atEnd && !outcome && chess.turn() !== human;

  useEffect(() => {
    const e = createEngine(setEngineError);
    setEngine(e);
    return () => e.dispose();
  }, []);

  useEffect(() => {
    try {
      const place = file && { index: file.index, opened: file.opened };
      localStorage.setItem(SAVE_KEY, JSON.stringify({ game, ply, file: place }));
    } catch {
      // Private browsing can block storage; the app still works without it.
    }
  }, [game, ply, file]);

  const entries = file?.entries;
  useEffect(() => {
    try {
      localStorage.removeItem(FILE_KEY);
      if (entries) localStorage.setItem(FILE_KEY, entries.map((e) => e.text).join("\n\n"));
    } catch {
      // A very large file doesn't fit; it then has to be loaded again after a reload.
    }
  }, [entries]);

  const play = useCallback(
    (move: Parameters<typeof playMove>[2]): boolean => {
      const next = playMove(game, ply, move);
      if (!next) return false;
      setState({ ...now, game: next.game, ply: next.ply });
      setNotice(next.replaced ? { text: "This move replaced the later ones.", undo: now } : null);
      setSelected(null);
      setPromotion(null);
      return true;
    },
    [now, game, ply],
  );

  const goTo = useCallback(
    (target: number) => {
      setState((s) => ({ ...s, ply: Math.min(Math.max(0, target), s.game.moves.length) }));
      setSelected(null);
      setPromotion(null);
    },
    [],
  );

  const open = (next: Game, text?: string, nextFile: GameFile | null = null) => {
    const browsing = !!file && file.entries === nextFile?.entries;
    // Going from game to game needs no message, unless moves tried on the last one are left behind.
    const lost = browsing && game.moves.join(" ") !== file.opened;
    const message = [text, lost && "Your moves in the last game weren't kept."].filter(Boolean).join(" ");
    setNotice(message || !browsing ? { text: message || "Position opened.", undo: now } : null);
    // Show a finished game from its start, ready to step through.
    setState({ game: next, ply: 0, file: nextFile });
    setSelected(null);
    setPromotion(null);
    setFlipped(blackFirst(next));
    setHints(false);
    setMode("analyze");
  };

  /** Opens the first readable game from `index` on, going in `direction`. Throws if there is none. */
  const openEntry = (entries: PgnEntry[], index: number, direction: 1 | -1 | 0, text = "") => {
    let problem: unknown;
    const skipped: number[] = [];
    for (let i = index; entries[i]; i += direction) {
      try {
        const { game: next } = parseGame(entries[i].text);
        const skip = skipped.length === 1 ? `Skipped game ${skipped[0]}, which couldn't be read.`
          : skipped.length ? `Skipped ${skipped.length} games that couldn't be read.` : "";
        open(next, `${text} ${skip}`.trim(), { entries, index: i, opened: next.moves.join(" ") });
        return;
      } catch (e) {
        problem ??= e;
        skipped.push(i + 1);
        if (!direction) break;
      }
    }
    throw problem;
  };

  const browse = (index: number, direction: 1 | -1 | 0) => {
    try {
      openEntry(file!.entries, index, direction);
    } catch {
      setNotice({ text: `Game ${index + 1} couldn't be read.` });
    }
  };

  /** Opens a FEN, a game, or a whole file of games. Throws an Error with a readable message. */
  const openText = (text: string) => {
    const entries = splitPgn(text);
    if (entries.length > 1) return openEntry(entries, 0, 1, `This file has ${entries.length} games.`);
    const { game: next, note } = parseGame(text);
    open(next, note);
  };

  const openFile = async (picked: File) => {
    if (picked.type.startsWith("image/")) return setPicture(picked);
    try {
      openText(decodeText(await picked.arrayBuffer()));
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : "Couldn't read this file." });
    }
  };

  // One engine serves both modes: it either analyzes or picks the reply.
  useEffect(() => {
    if (!engine || picture || mode === "edit" || outcome || (mode === "play" ? !engineToMove : !hints)) return;
    const base = {
      startFen: game.startFen,
      uciMoves: replay(game, ply).history({ verbose: true }).map((m) => m.lan),
      whiteToMove: chess.turn() === "w",
    };
    if (mode === "play") {
      engine.search({ ...base, lines: 1, go: "movetime 800", elo: LEVELS[level].elo, onBest: play });
    } else {
      engine.search({
        ...base,
        lines: 3,
        go: "depth 24 movetime 20000",
        onLine: (line) =>
          setAnalysis((old) => {
            const lines = old.fen === fen ? [...old.lines] : [];
            lines[line.rank - 1] = line;
            return { fen, lines };
          }),
      });
    }
    return () => engine.cancel();
  }, [engine, mode, engineToMove, outcome, game, ply, chess, fen, level, play, picture, hints]);

  // A picture can be pasted or dropped anywhere in the app.
  useEffect(() => {
    const take = (list: FileList | undefined | null): boolean => {
      const file = [...(list ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) setPicture(file);
      return !!file;
    };
    const onPaste = (e: ClipboardEvent) => {
      if (take(e.clipboardData?.files)) e.preventDefault();
    };
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault(); // otherwise the browser leaves the app to show the file
      take(e.dataTransfer.files);
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const keys = useRef({ goTo, ply });
  keys.current = { goTo, ply };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, .corner") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft") keys.current.goTo(keys.current.ply - 1);
      else if (e.key === "ArrowRight") keys.current.goTo(keys.current.ply + 1);
      else if (e.key === "Escape") {
        setSelected(null);
        setPromotion(null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const lines = mode === "analyze" && hints && analysis.fen === fen ? analysis.lines.filter(Boolean) : [];
  const best = lines[0];
  const targets = selected ? legalTargets(chess, selected) : [];
  const canMove = !outcome && !engineToMove;

  const tryMove = (from: string, to: string): boolean => {
    if (!canMove) return false;
    if (isPromotion(chess, from, to)) {
      setPromotion({ from, to });
      return false;
    }
    return play({ from, to });
  };

  const squareStyles: Record<string, CSSProperties> = {};
  if (last) for (const s of [last.from, last.to]) squareStyles[s] = { backgroundColor: "rgba(120, 150, 60, .55)" };
  if (chess.isCheck()) {
    const [king] = chess.findPiece({ type: "k", color: chess.turn() });
    squareStyles[king] = { boxShadow: "inset 0 0 0 4px #c8402f" };
  }
  if (selected) squareStyles[selected] = { backgroundColor: "rgba(120, 150, 60, .85)" };
  for (const t of targets)
    squareStyles[t] = {
      ...squareStyles[t],
      backgroundImage: chess.get(t as never)
        ? "radial-gradient(circle, transparent 60%, rgba(50,28,8,.42) 61%)"
        : "radial-gradient(circle, rgba(50,28,8,.42) 17%, transparent 18%)",
    };

  if (picture)
    return (
      <Shell pieceSet={pieceSet} setPieceSet={setPieceSet}>
        <PictureImport
          file={picture}
          pieceSet={pieceSet}
          onCancel={() => setPicture(null)}
          onDone={(f) => {
            open(newGame(f), "Position read from your picture.");
            setPicture(null);
          }}
        />
      </Shell>
    );

  if (mode === "edit")
    return (
      <Shell pieceSet={pieceSet} setPieceSet={setPieceSet}>
        <Editor
          start={{ placement: fenToPlacement(fen), turn: chess.turn(), castling: fen.split(" ")[2] }}
          flipped={flipped}
          pieceSet={pieceSet}
          onCancel={() => setMode("analyze")}
          onDone={(f) => open(newGame(f), "New position ready.")}
        />
      </Shell>
    );

  const status = outcome ?? (engineToMove ? "Stockfish is thinking…" : null);

  return (
    <Shell pieceSet={pieceSet} setPieceSet={setPieceSet}>
      <main className="layout">
        <section className="board-area" aria-label="Chessboard">
          <div className="board-row">
            {mode === "analyze" && hints && (
              <div
                className={`eval ${flipped ? "flipped" : ""}`}
                role="img"
                aria-label={best ? `Evaluation ${formatScore(best)}` : "Evaluation"}
              >
                <div style={{ height: `${best ? whiteShare(best) : 50}%` }} />
              </div>
            )}
            <div className="board">
              <Board
                pieceSet={pieceSet}
                options={{
                  id: "main",
                  position: fen,
                  boardOrientation: flipped ? "black" : "white",
                  squareStyles,
                  arrows: best?.pv[0]
                    ? [{ startSquare: best.pv[0].slice(0, 2), endSquare: best.pv[0].slice(2, 4), color: "#1f6f8f" }]
                    : [],
                  allowDrawingArrows: false,
                  canDragPiece: ({ piece }) => canMove && piece.pieceType[0] === chess.turn(),
                  onPieceDrop: ({ sourceSquare, targetSquare }) =>
                    !!targetSquare && sourceSquare !== targetSquare && tryMove(sourceSquare, targetSquare),
                  onSquareClick: ({ square, piece }) => {
                    if (selected && targets.includes(square)) tryMove(selected, square);
                    else if (canMove && piece?.pieceType[0] === chess.turn() && square !== selected) setSelected(square);
                    else setSelected(null);
                  },
                }}
              />
              {promotion && (
                <div className="promotion" role="dialog" aria-label="Choose a promotion piece">
                  <p>Promote to</p>
                  <div>
                    {["q", "r", "b", "n"].map((p, i) => {
                      const code = chess.turn() + p.toUpperCase();
                      return (
                        <button
                          key={p}
                          className="swatch"
                          autoFocus={i === 0}
                          aria-label={pieceName(code)}
                          onClick={() => play({ ...promotion, promotion: p })}
                        >
                          {pieceSets[pieceSet][code]()}
                        </button>
                      );
                    })}
                  </div>
                  <button onClick={() => setPromotion(null)}>Cancel</button>
                </div>
              )}
            </div>
          </div>
          {file && (
            <GameBrowser
              entries={file.entries}
              index={file.index}
              onStep={(d) => browse(file.index + d, d)}
              onPick={(i) => browse(i, 0)}
            />
          )}
          <div className="controls">
            <button className="step" onClick={() => goTo(0)} disabled={ply === 0} aria-label="First move">{"⏮\uFE0E"}</button>
            <button className="step" onClick={() => goTo(ply - 1)} disabled={ply === 0} aria-label="Previous move">{"◀\uFE0E"}</button>
            <button className="step" onClick={() => goTo(ply + 1)} disabled={atEnd} aria-label="Next move">{"▶\uFE0E"}</button>
            <button className="step" onClick={() => goTo(game.moves.length)} disabled={atEnd} aria-label="Last move">{"⏭\uFE0E"}</button>
            <button onClick={() => setFlipped(!flipped)}>Flip board</button>
            {mode === "analyze" && !outcome && (
              <button className={hints ? "primary" : ""} onClick={() => setHints(!hints)}>{hints ? "Engine On" : "Engine Off"}</button>
            )}
          </div>
          <div className="controls">
            <label className="button primary">
              Load diagram
              <input
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) setPicture(file);
                }}
              />
            </label>
            <label className="button">
              Load PGN
              {/* No "accept": iPhones may gray out file types they don't know, like .pgn. */}
              <input
                type="file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void openFile(file);
                }}
              />
            </label>
            <button onClick={() => setMode("edit")}>Edit position</button>
          </div>
          <p className="hint tip">You can also paste or drop a screenshot or diagram here.</p>
        </section>

        <aside className="panel">
          <div className="tabs" role="group" aria-label="Mode">
            <button aria-pressed={mode === "analyze"} onClick={() => setMode("analyze")}>Analyze</button>
            <button
              aria-pressed={mode === "play"}
              onClick={() => {
                if (mode === "play") return;
                setHints(false);
                setHuman(chess.turn());
                setFlipped(chess.turn() === "b");
                setMode("play");
              }}
            >
              Play Stockfish
            </button>
          </div>

          {status && <p className="status" role="status">{status}</p>}
          {engineError && <p className="problem">{engineError}</p>}
          {notice && (
            <p className="notice">
              {notice.text}{" "}
              {notice.undo && (
                <button
                  className="link"
                  onClick={() => {
                    setState(notice.undo!);
                    if (notice.undo!.game.startFen !== game.startFen) setFlipped(blackFirst(notice.undo!.game));
                    setNotice(null);
                  }}
                >
                  Undo
                </button>
              )}
            </p>
          )}

          {mode === "analyze" && !outcome && hints && (
            <section aria-label="Engine analysis">
              <h2>
                Best moves <span className="depth">{best ? `depth ${best.depth}` : engineError ? "" : "loading…"}</span>
              </h2>
              <ol className="lines">
                {lines.map((line) => {
                  const sans = pvToSan(fen, line.pv);
                  return (
                    <li key={line.rank}>
                      <button onClick={() => play(line.pv[0])} title={`Play ${sans[0]}`}>
                        <strong>{formatScore(line)}</strong>
                        <span>{numberMoves(fen, sans)}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          {mode === "play" && (
            <section className="play" aria-label="Game settings">
              <label>
                You play
                <select
                  value={human}
                  onChange={(e) => {
                    setHuman(e.target.value as Color);
                    setFlipped(e.target.value === "b");
                  }}
                >
                  <option value="w">White</option>
                  <option value="b">Black</option>
                </select>
              </label>
              <label>
                Strength
                <select value={level} onChange={(e) => setLevel(Number(e.target.value))}>
                  {LEVELS.map((l, i) => (
                    <option key={l.label} value={i}>{l.label}</option>
                  ))}
                </select>
              </label>
              <button
                disabled={ply === 0}
                onClick={() => {
                  // Go back to the player's own previous turn.
                  const back = chess.turn() === human ? 2 : 1;
                  const to = Math.max(0, ply - back);
                  setState({ game: { ...game, moves: game.moves.slice(0, to) }, ply: to, file });
                  setNotice({ text: "Move taken back.", undo: now });
                  setSelected(null);
                }}
              >
                Take back
              </button>
              {!atEnd && <p className="hint">You're looking at an earlier position. Go to the last move to continue.</p>}
            </section>
          )}

          {game.moves.length > 0 && (
            <section aria-label="Moves">
              <h2>Moves</h2>
              <MoveList game={game} ply={ply} goTo={goTo} />
            </section>
          )}

          <Files game={game} fen={fen} openText={openText} startNew={() => open(newGame(), "New game ready.")} />
        </aside>
      </main>
    </Shell>
  );
}

function Shell(props: { pieceSet: PieceSet; setPieceSet: (s: PieceSet) => void; children: React.ReactNode }) {
  return (
    <div className="app">
      <header>
        <h1>Chess Reader <span className="by">by H.H.</span></h1>
        <label>
          Pieces
          <select value={props.pieceSet} onChange={(e) => props.setPieceSet(e.target.value as PieceSet)}>
            <option value="staunton">Staunton</option>
            <option value="plain">Plain</option>
          </select>
        </label>
      </header>
      {props.children}
      <footer>
        Analysis by <a href="https://github.com/nmrugg/stockfish.js">Stockfish 19 lite</a>, licensed under the{" "}
        <a href={`${import.meta.env.BASE_URL}engine/LICENSE.txt`}>GPL v3</a>.
      </footer>
    </div>
  );
}

function MoveList({ game, ply, goTo }: { game: Game; ply: number; goTo: (n: number) => void }) {
  const [, turn, , , , full] = game.startFen.split(" ");
  const offset = turn === "b" ? 1 : 0;
  return (
    <div className="moves">
      {game.moves.map((san, i) => {
        const half = i + offset;
        const number = Number(full) + Math.floor(half / 2);
        return (
          <span key={i}>
            {half % 2 === 0 ? `${number}. ` : i === 0 ? `${number}… ` : ""}
            <button aria-current={ply === i + 1 ? "step" : undefined} onClick={() => goTo(i + 1)}>{san}</button>
          </span>
        );
      })}
    </div>
  );
}

function Files(props: { game: Game; fen: string; openText: (text: string) => void; startNew: () => void }) {
  const [text, setText] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const load = (input: string) => {
    try {
      props.openText(input);
      setText("");
      setMessage(null);
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "Couldn't read this.", error: true });
    }
  };
  const copy = async (value: string, name: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setMessage({ text: `${name} copied.` });
    } catch {
      setText(value);
      setMessage({ text: `Couldn't reach the clipboard. The ${name} is in the box above, ready to copy.` });
    }
  };
  const save = () => {
    const url = URL.createObjectURL(new Blob([`${toPgn(props.game)}\n`], { type: "application/x-chess-pgn" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "game.pgn";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section aria-label="Open and save">
      <h2>Open or save</h2>
      <textarea
        aria-label="FEN or PGN"
        placeholder="Paste a FEN or PGN here"
        rows={3}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="row">
        <button onClick={() => load(text)} disabled={!text.trim()}>Open text</button>
        <button onClick={props.startNew}>New game</button>
      </div>
      <div className="row">
        <button onClick={() => copy(props.fen, "FEN")}>Copy FEN</button>
        <button onClick={() => copy(toPgn(props.game), "PGN")}>Copy PGN</button>
        <button onClick={save}>Save PGN</button>
      </div>
      <p className={message?.error ? "problem" : "hint"} role="status">{message?.text}</p>
    </section>
  );
}
