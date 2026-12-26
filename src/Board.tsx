import { Chessboard, type ChessboardOptions } from "react-chessboard";
import wood from "./assets/board.webp";
import frame from "./assets/frame.webp";
import { pieceSets, type PieceSet } from "./pieces";

const clear = { backgroundColor: "transparent" };

/** The shared look of every board in the app: wooden squares in a frame that carries the coordinates. */
export function Board({ pieceSet, options }: { pieceSet: PieceSet; options: ChessboardOptions }) {
  const flipped = options.boardOrientation === "black";
  const files = [..."abcdefgh"];
  const ranks = [..."87654321"];
  if (flipped) {
    files.reverse();
    ranks.reverse();
  }
  return (
    <div className="wooden" style={{ backgroundImage: `url(${frame})` }}>
      <div className="ranks" aria-hidden="true">{ranks.map((r) => <span key={r}>{r}</span>)}</div>
      <Chessboard
        options={{
          pieces: pieceSets[pieceSet],
          // One picture covers the whole board, so the squares themselves are see-through.
          boardStyle: { backgroundImage: `url(${wood})`, backgroundSize: "100% 100%" },
          lightSquareStyle: clear,
          darkSquareStyle: clear,
          showNotation: false,
          animationDurationInMs: 160,
          ...options,
        }}
      />
      <div className="files" aria-hidden="true">{files.map((f) => <span key={f}>{f}</span>)}</div>
    </div>
  );
}
