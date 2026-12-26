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
  toPgn,
  type Game,
} from "./chess";
import { Editor } from "./Editor";
import { PictureImport } from "./PictureImport";
import { createEngine, formatScore, whiteShare, type Engine, type Line } from "./engine";
import { pieceName, pieceSets, type PieceSet } from "./pieces";

const FIRST_POSITION = "r5rk/1R3p1p/4p3/2Np1p2/p1nP4/P1P3PP/3q1PK1/1Q2R3 w - - 0 1";
const SAVE_KEY = "chess-reader";
const LEVELS = [
  { label: "Club player (1320)", elo: 1320 },
  { label: "Strong club (1700)", elo: 1700 },
  { label: "Expert (2100)", elo: 2100 },
  { label: "Master (2500)", elo: 2500 },
  { label: "Full strength", elo: undefined },
];

type State = { game: Game; ply: number };
type Mode = "analyze" | "play" | "edit";

function loadSaved(): State {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? "") as State;
    replay(saved.game);
    return { game: saved.game, ply: Math.min(Math.max(0, saved.ply), saved.game.moves.length) };
  } catch {
    return { game: newGame(FIRST_POSITION), ply: 0 };
  }
}

export function App() {
  const [{ game, ply }, setState] = useState<State>(loadSaved);
  const [mode, setMode] = useState<Mode>("analyze");
  const [flipped, setFlipped] = useState(false);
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
  const [typed, setTyped] = useState("");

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
      localStorage.setItem(SAVE_KEY, JSON.stringify({ game, ply }));
    } catch {
      // Private browsing can block storage; the app still works without it.
    }
  }, [game, ply]);

  const play = useCallback(
    (move: Parameters<typeof playMove>[2]): boolean => {
      const next = playMove(game, ply, move);
      if (!next) return false;
      setState({ game: next.game, ply: next.ply });
      setNotice(next.replaced ? { text: "This move replaced the later ones.", undo: { game, ply } } : null);
      setSelected(null);
      setPromotion(null);
      return true;
    },
    [game, ply],
  );

  const goTo = useCallback(
    (target: number) => {
      setState((s) => ({ ...s, ply: Math.min(Math.max(0, target), s.game.moves.length) }));
      setSelected(null);
      setPromotion(null);
    },
    [],
  );

  const open = (next: Game, text?: string) => {
    setNotice({ text: text ?? "Position opened.", undo: { game, ply } });
    // Show a finished game from its start, ready to step through.
    setState({ game: next, ply: 0 });
    setSelected(null);
    setPromotion(null);
    if (mode === "play") setFlipped(false);
    setHints(false);
    setMode("analyze");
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
          onDone={(f, blackBelow) => {
            open(newGame(f), "Position read from your picture.");
            setFlipped(blackBelow);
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

  const turnName = chess.turn() === "w" ? "White" : "Black";
  const status = outcome ?? (engineToMove ? "Stockfish is thinking…" : `${turnName} to move${chess.isCheck() ? ", in check" : ""}`);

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
          <div className="controls">
            <button onClick={() => goTo(0)} disabled={ply === 0} aria-label="First move">{"⏮\uFE0E"}</button>
            <button onClick={() => goTo(ply - 1)} disabled={ply === 0} aria-label="Previous move">{"◀\uFE0E"}</button>
            <button onClick={() => goTo(ply + 1)} disabled={atEnd} aria-label="Next move">{"▶\uFE0E"}</button>
            <button onClick={() => goTo(game.moves.length)} disabled={atEnd} aria-label="Last move">{"⏭\uFE0E"}</button>
            <button onClick={() => setFlipped(!flipped)}>Flip board</button>
            <button onClick={() => setMode("edit")}>Edit position</button>
            <label className="button primary">
              Read a picture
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

          <p className="status" role="status">{status}</p>
          {engineError && <p className="problem">{engineError}</p>}
          {notice && (
            <p className="notice">
              {notice.text}{" "}
              {notice.undo && (
                <button
                  className="link"
                  onClick={() => {
                    setState(notice.undo!);
                    setNotice(null);
                  }}
                >
                  Undo
                </button>
              )}
            </p>
          )}

          {mode === "analyze" && !outcome && (
            <button className="hints" aria-expanded={hints} onClick={() => setHints(!hints)}>
              {hints ? "Hide best moves" : "Show best moves"}
            </button>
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
              <p className="hint">Scores are in pawns. Plus is better for White, minus for Black.</p>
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
                  setState({ game: { ...game, moves: game.moves.slice(0, to) }, ply: to });
                  setNotice({ text: "Move taken back.", undo: { game, ply } });
                  setSelected(null);
                }}
              >
                Take back
              </button>
              {!atEnd && <p className="hint">You're looking at an earlier position. Go to the last move to continue.</p>}
            </section>
          )}

          <section aria-label="Moves">
            <h2>Moves</h2>
            <MoveList game={game} ply={ply} goTo={goTo} />
            {canMove && (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!typed.trim()) return;
                  if (play(typed.trim())) setTyped("");
                  else setNotice({ text: `${typed.trim()} isn't a legal move here.` });
                }}
              >
                <input
                  aria-label="Type a move"
                  placeholder="Type a move, like Nf3"
                  value={typed}
                  autoCapitalize="off"
                  autoComplete="off"
                  onChange={(e) => setTyped(e.target.value)}
                />
                <button>Play</button>
              </form>
            )}
          </section>

          <Files game={game} fen={fen} open={open} startNew={() => open(newGame(), "New game ready.")} />
        </aside>
      </main>
    </Shell>
  );
}

function Shell(props: { pieceSet: PieceSet; setPieceSet: (s: PieceSet) => void; children: React.ReactNode }) {
  return (
    <div className="app">
      <header>
        <h1>Chess Reader</h1>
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
  if (!game.moves.length) return <p className="hint">No moves yet. Drag a piece, or click it and then a square.</p>;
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

function Files(props: { game: Game; fen: string; open: (g: Game, note?: string) => void; startNew: () => void }) {
  const [text, setText] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const load = (input: string) => {
    try {
      const { game, note } = parseGame(input);
      props.open(game, note);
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
        <label className="button">
          Open file
          <input
            type="file"
            accept=".pgn,.fen,.txt"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) load(await file.text());
            }}
          />
        </label>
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
