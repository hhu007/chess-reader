import type { Color } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Board } from "./Board";
import {
  DEFAULT_POSITION,
  cutAt,
  datedFileName,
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
  toNamedPgn,
  toPgn,
  type Game,
  type PgnEntry,
} from "./chess";
import { Editor } from "./Editor";
import { GameBrowser } from "./GameBrowser";
import { PictureImport } from "./PictureImport";
import { MY_FILES, addToMyFile, giveFile, noGames, readMyGames, shownName, takeBackSaved, type MyFile, type MyGames } from "./myFiles";
import { createEngine, formatScore, whiteShare, type Engine, type Line } from "./engine";
import { pieceName, pieceSets, type PieceSet } from "./pieces";

const SAVE_KEY = "chess-reader-3";
/** Before there were tabs, one board was saved here. */
const ONE_BOARD_KEY = "chess-reader-2";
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

/** Each tab has its own board, so reading a diagram doesn't close the PGN file being studied. */
const TABS = { diagram: "Diagram", pgn: "PGN", play: "Play" } as const;
type Tab = keyof typeof TABS;
type Boards = Record<Tab, State>;
type SavedBoard = { game: Game; ply: number; file?: Omit<GameFile, "entries"> | null };

const emptyBoard = (): State => ({ game: newGame(), ply: 0, file: null });

function restore(saved: SavedBoard | undefined): State {
  try {
    replay(saved!.game);
    const entries = saved!.file ? splitPgn(localStorage.getItem(FILE_KEY) ?? "") : [];
    return {
      game: saved!.game,
      ply: Math.min(Math.max(0, saved!.ply), saved!.game.moves.length),
      file: saved!.file && entries[saved!.file.index] ? { ...saved!.file, entries } : null,
    };
  } catch {
    return emptyBoard();
  }
}

function loadSaved(): { tab: Tab; boards: Boards } {
  const boards: Boards = { diagram: emptyBoard(), pgn: emptyBoard(), play: emptyBoard() };
  try {
    const current = localStorage.getItem(SAVE_KEY);
    if (current) {
      const saved: { tab: Tab; boards: Record<Tab, SavedBoard> } = JSON.parse(current);
      for (const tab of Object.keys(TABS) as Tab[]) boards[tab] = restore(saved.boards[tab]);
      return { tab: saved.tab in TABS ? saved.tab : "diagram", boards };
    }
    const one = localStorage.getItem(ONE_BOARD_KEY);
    const saved: SavedBoard = JSON.parse(one ?? localStorage.getItem(OLD_KEY) ?? "null");
    if (saved && (one || saved.game.startFen !== OLD_DEFAULT || saved.game.moves.length)) {
      const tab = saved.file ? "pgn" : "play";
      boards[tab] = restore(saved);
      return { tab, boards };
    }
  } catch {
    // Nothing usable was saved.
  }
  return { tab: "diagram", boards };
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
  const [saved] = useState(loadSaved);
  const [tab, setTab] = useState<Tab>(saved.tab);
  const [boards, setBoards] = useState<Boards>(saved.boards);
  const now = boards[tab];
  const setState = useCallback(
    (next: State | ((old: State) => State)) =>
      setBoards((all) => ({ ...all, [tab]: typeof next === "function" ? next(all[tab]) : next })),
    [tab],
  );
  const { game, ply, file } = now;
  const [mode, setMode] = useState<Mode>("analyze");
  const [flipped, setFlipped] = useState(() => blackFirst(game));
  const [pieceSet, setPieceSet] = useState<PieceSet>("staunton");
  const [human, setHuman] = useState<Color>("w");
  const [level, setLevel] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: State; undoSave?: { id: number; game: Game; file: MyFile } } | null>(null);
  const [myGames, setMyGames] = useState<MyGames>(noGames);
  /** What was saved where, so that a second tap doesn't add the same game twice. */
  const [savedIn, setSavedIn] = useState<{ game: Game; file: MyFile }[]>([]);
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
      const slim = (s: State): SavedBoard => ({ ...s, file: s.file && { index: s.file.index, opened: s.file.opened } });
      const all = { diagram: slim(boards.diagram), pgn: slim(boards.pgn), play: slim(boards.play) };
      localStorage.setItem(SAVE_KEY, JSON.stringify({ tab, boards: all }));
    } catch {
      // Private browsing can block storage; the app still works without it.
    }
  }, [boards, tab]);

  useEffect(() => {
    readMyGames().then(setMyGames, () => {});
  }, []);

  const goToTab = (next: Tab) => {
    if (next === tab) return;
    setTab(next);
    setFlipped(blackFirst(boards[next].game));
    setMode("analyze");
    setHints(false);
    setSelected(null);
    setPromotion(null);
    setNotice(null);
  };

  /** Pictures are always read into the Diagram tab, also when they're pasted elsewhere. */
  const openPicture = (picked: Blob) => {
    goToTab("diagram");
    setPicture(picked);
  };

  const saveTo = async (name: MyFile) => {
    setSavedIn((old) => [...old.slice(-30), { game, file: name }]);
    const forget = () => setSavedIn((old) => old.filter((s) => s.game !== game || s.file !== name));
    try {
      const { id, number } = await addToMyFile(name, (n) => toNamedPgn(game, `${shownName(name)} ${n}`, new Date()));
      setNotice({ text: `Saved in ${shownName(name)} as game ${number}.`, undoSave: { id, game, file: name } });
      setMyGames(await readMyGames());
    } catch {
      forget();
      setNotice({ text: `Couldn't save in ${shownName(name)}. The browser may be blocking storage, as in private browsing.` });
    }
  };

  const undo = async ({ undo: before, undoSave }: NonNullable<typeof notice>) => {
    setNotice(null);
    if (before) {
      setState(before);
      if (before.game.startFen !== game.startFen) setFlipped(blackFirst(before.game));
      // A game with moves still to come is for looking at, not for playing on.
      if (before.ply < before.game.moves.length) setMode("analyze");
    }
    if (undoSave) {
      try {
        await takeBackSaved(undoSave.id);
        setSavedIn((old) => old.filter((s) => s.game !== undoSave.game || s.file !== undoSave.file));
        setMyGames(await readMyGames());
      } catch {
        setNotice({ text: `Couldn't take the game out of ${shownName(undoSave.file)}.` });
      }
    }
  };

  const entries = boards.pgn.file?.entries;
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
    [now, game, ply, setState],
  );

  const goTo = useCallback(
    (target: number) => {
      setState((s) => ({ ...s, ply: Math.min(Math.max(0, target), s.game.moves.length) }));
      setSelected(null);
      setPromotion(null);
    },
    [setState],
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
    if (picked.type.startsWith("image/")) return openPicture(picked);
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
      if (file) keys.current.openPicture(file);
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

  const keys = useRef({ goTo, ply, openPicture });
  keys.current = { goTo, ply, openPicture };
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

  const untouched = !game.moves.length && game.startFen === DEFAULT_POSITION;
  const status = outcome ?? (engineToMove ? "Stockfish is thinking…" : null);

  return (
    <Shell pieceSet={pieceSet} setPieceSet={setPieceSet}>
      <main className="layout">
        <section className="board-area" aria-label="Chessboard">
          <nav className="tabs main-tabs" aria-label="What to do">
            {(Object.keys(TABS) as Tab[]).map((t) => (
              <button key={t} aria-current={t === tab ? "page" : undefined} onClick={() => goToTab(t)}>{TABS[t]}</button>
            ))}
          </nav>
          <div className="controls tools">
            {tab === "diagram" && (
              <>
                <label className="button primary touch">
                  Camera
                  <PictureInput camera onPick={openPicture} />
                </label>
                <label className="button primary">
                  Load diagram
                  <PictureInput onPick={openPicture} />
                </label>
              </>
            )}
            {tab === "pgn" && (
              <>
                <label className="button primary">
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
                <select
                  className="collection"
                  aria-label="Open a collection"
                  value=""
                  onChange={(e) => {
                    const name = e.target.value as MyFile;
                    openEntry(splitPgn(myGames[name].join("\n\n")), 0, 1, `${shownName(name)} opened.`);
                  }}
                >
                  <option value="" disabled>Pick collection</option>
                  {MY_FILES.map((name) => (
                    <option key={name} value={name} disabled={!myGames[name].length}>{shownName(name)} ({myGames[name].length})</option>
                  ))}
                </select>
              </>
            )}
            {tab === "play" && (
              <button
                className="primary"
                onClick={() => {
                  open(newGame(), "New game ready.");
                  if (mode !== "play") return;
                  setMode("play");
                  setFlipped(human === "b");
                }}
              >
                New game
              </button>
            )}
            {tab !== "pgn" && <button onClick={() => setMode("edit")}>Edit position</button>}
          </div>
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
          {tab === "diagram" && <p className="hint tip">You can also paste or drop a screenshot or diagram here.</p>}
        </section>

        <aside className="panel">
          {status && <p className="status" role="status">{status}</p>}
          <section aria-label="Save this game">
            <h2>Add to my collection</h2>
            <div className="save">
              {MY_FILES.map((name) => {
                const there = savedIn.some((s) => s.game === game && s.file === name);
                return (
                  <button key={name} disabled={there || untouched} onClick={() => void saveTo(name)}>
                    {there ? "✓ " : ""}{shownName(name)}
                  </button>
                );
              })}
            </div>
          </section>
          {notice && (
            <p className="notice" role="status">
              {notice.text}{" "}
              {(notice.undo || notice.undoSave) && <button className="link" onClick={() => void undo(notice)}>Undo</button>}
            </p>
          )}
          <div className="tabs" role="group" aria-label="Opponent">
            <button aria-pressed={mode === "analyze"} onClick={() => setMode("analyze")}>Play both sides</button>
            <button
              aria-pressed={mode === "play"}
              onClick={() => {
                if (mode === "play") return;
                // Stockfish answers only at the end of a game, so later moves have to go.
                const next = cutAt(game, ply);
                if (next !== game) {
                  setState({ ...now, game: next });
                  setNotice({ text: "Playing from here. The later moves were removed.", undo: now });
                }
                setHints(false);
                setHuman(chess.turn());
                setFlipped(chess.turn() === "b");
                setMode("play");
              }}
            >
              Play Stockfish
            </button>
          </div>
          {engineError && <p className="problem">{engineError}</p>}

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

          {tab === "pgn" && (
            <>
              <section aria-label="Copies of the collections">
                <h2>Add current collection to local file</h2>
                <div className="save">
                  {MY_FILES.map((name) => (
                    <button
                      key={name}
                      disabled={!myGames[name].length}
                      aria-label={`Save ${shownName(name)} to a local file`}
                      onClick={() => void giveFile(datedFileName(shownName(name), new Date()), myGames[name].join("\n\n"))}
                    >
                      {shownName(name)}
                    </button>
                  ))}
                </div>
              </section>
              <Files game={game} fen={fen} openText={openText} />
            </>
          )}
        </aside>
      </main>
    </Shell>
  );
}

function PictureInput({ camera, onPick }: { camera?: boolean; onPick: (picked: File) => void }) {
  return (
    <input
      type="file"
      accept="image/*"
      capture={camera ? "environment" : undefined}
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) onPick(file);
      }}
    />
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
        Analysis by <a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noreferrer">Stockfish 19 lite</a>, licensed under the{" "}
        <a href={`${import.meta.env.BASE_URL}engine/LICENSE.txt`} target="_blank" rel="noreferrer">GPL v3</a>.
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

function Files(props: { game: Game; fen: string; openText: (text: string) => void }) {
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
  return (
    <section aria-label="Open and save">
      <h2>Paste or copy</h2>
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
      </div>
      <div className="row">
        <button onClick={() => copy(props.fen, "FEN")}>Copy FEN</button>
        <button onClick={() => copy(toPgn(props.game), "PGN")}>Copy PGN</button>
        <button onClick={() => void giveFile(datedFileName("game", new Date()), toPgn(props.game))}>Save PGN</button>
      </div>
      <p className={message?.error ? "problem" : "hint"} role="status">{message?.text}</p>
    </section>
  );
}
