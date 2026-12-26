import type { Color } from "chess.js";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Board } from "./Board";
import {
  DEFAULT_POSITION,
  fenToPlacement,
  placementToFen,
  positionProblem,
  possibleCastling,
  type Placement,
} from "./chess";
import { PIECE_CODES, pieceName, pieceSets, type PieceSet } from "./pieces";

const RIGHTS = [
  ["K", "White, king side"],
  ["Q", "White, queen side"],
  ["k", "Black, king side"],
  ["q", "Black, queen side"],
];

export function Editor(props: {
  /** `turn` is null when it's unknown, as it is after reading a picture. Then two buttons ask for it. */
  start: { placement: Placement; turn: Color | null; castling: string };
  /** Squares the picture reader wasn't sure about. */
  unsure?: string[];
  flipped: boolean;
  pieceSet: PieceSet;
  onDone: (fen: string) => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const [placement, setPlacement] = useState<Placement>(props.start.placement);
  const [turn, setTurn] = useState<Color>(props.start.turn ?? "w");
  const askTurn = props.start.turn === null;
  const [castling, setCastling] = useState(props.start.castling);
  const [brush, setBrush] = useState<string>("move");
  const [unsure, setUnsure] = useState(props.unsure ?? []);

  const choices = (askTurn ? (["w", "b"] as const) : [turn]).map((c) => {
    const fen = placementToFen(placement, c, castling);
    return { turn: c, fen, problem: positionProblem(fen) };
  });
  const problems = [...new Set(choices.map((c) => c.problem).filter(Boolean))].join(" ");
  const allowed = possibleCastling(placement);
  const pieces = pieceSets[props.pieceSet];

  const checked = (...squares: string[]) => setUnsure((old) => old.filter((s) => !squares.includes(s)));
  const squareStyles: Record<string, CSSProperties> = {};
  for (const s of unsure) squareStyles[s] = { boxShadow: "inset 0 0 0 4px #1f6f8f" };

  const put = (square: string, piece: string | null) => {
    checked(square);
    setPlacement((old) => {
      const { [square]: _gone, ...rest } = old;
      return piece ? { ...rest, [square]: piece } : rest;
    });
  };

  const finish = (
    <>
      {unsure.length > 0 && (
        <p className="notice">
          Please check the {unsure.length === 1 ? "square" : `${unsure.length} squares`} marked in blue:{" "}
          {unsure.join(", ")}. Click a square to clear its mark.
        </p>
      )}
      {!askTurn && (
        <fieldset>
          <legend>Whose turn is it?</legend>
          {(["w", "b"] as const).map((c) => (
            <label key={c}>
              <input type="radio" name="turn" checked={turn === c} onChange={() => setTurn(c)} />
              {c === "w" ? "White" : "Black"}
            </label>
          ))}
        </fieldset>
      )}

      {allowed && (
        <fieldset>
          <legend>Who can still castle?</legend>
          {RIGHTS.filter(([c]) => allowed.includes(c)).map(([c, label]) => (
            <label key={c}>
              <input
                type="checkbox"
                checked={castling.includes(c)}
                onChange={(e) =>
                  setCastling((old) => (e.target.checked ? old.replace("-", "") + c : old.replace(c, "")))
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}

      <p className="problem" role="status">{problems}</p>
      <div className="row">
        {choices.map((c) => (
          <button key={c.turn} className="primary" disabled={!!c.problem} onClick={() => props.onDone(c.fen)}>
            {!askTurn ? "Use this position" : c.turn === "w" ? "White first" : "Black first"}
          </button>
        ))}
        <button onClick={props.onCancel}>Cancel</button>
      </div>
    </>
  );

  return (
    <main className="layout">
      <section className="board-area" aria-label="Position editor">
        <div className="board">
          <Board
            pieceSet={props.pieceSet}
            options={{
              id: "editor",
              position: Object.fromEntries(Object.entries(placement).map(([s, p]) => [s, { pieceType: p }])),
              squareStyles,
              boardOrientation: props.flipped ? "black" : "white",
              allowDragOffBoard: true,
              allowDrawingArrows: false,
              showAnimations: false,
              onSquareClick: ({ square }) => {
                checked(square);
                if (brush === "erase") put(square, null);
                else if (brush !== "move") put(square, placement[square] === brush ? null : brush);
              },
              onPieceDrop: ({ sourceSquare, targetSquare }) => {
                if (sourceSquare === targetSquare) return false;
                checked(sourceSquare, ...(targetSquare ? [targetSquare] : []));
                setPlacement((old) => {
                  const { [sourceSquare]: piece, ...rest } = old;
                  return piece && targetSquare ? { ...rest, [targetSquare]: piece } : rest;
                });
                return true;
              },
            }}
          />
        </div>
      </section>

      <aside className="panel">
        {/* After reading a picture, what's needed to go on comes first: on a phone the rest is below the screen. */}
        {props.children && finish}
        {props.children}
        <h2>{props.children ? "Fix any mistakes" : "Set up the position"}</h2>
        <p className="hint">Pick a piece, then click squares to place it. Drag a piece off the board to remove it.</p>
        <div className="palette" role="group" aria-label="Pieces">
          {["w", "b"].flatMap((color) =>
            PIECE_CODES.map((type) => {
              const code = color + type;
              return (
                <button
                  key={code}
                  className="swatch"
                  aria-label={pieceName(code)}
                  title={pieceName(code)}
                  aria-pressed={brush === code}
                  onClick={() => setBrush(code)}
                >
                  {pieces[code]()}
                </button>
              );
            }),
          )}
        </div>
        <div className="row">
          <button aria-pressed={brush === "move"} onClick={() => setBrush("move")}>Move pieces</button>
          <button aria-pressed={brush === "erase"} onClick={() => setBrush("erase")}>Erase</button>
          <button onClick={() => setPlacement({})}>Clear board</button>
          <button
            onClick={() => {
              setPlacement(fenToPlacement(DEFAULT_POSITION));
              setTurn("w");
              setCastling("KQkq");
            }}
          >
            Starting position
          </button>
        </div>
        {!props.children && finish}
      </aside>
    </main>
  );
}
