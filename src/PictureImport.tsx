import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { Placement } from "./chess";
import { Editor } from "./Editor";
import type { PieceSet } from "./pieces";
import {
  blackIsBelow,
  decodeModel,
  findBoard,
  readSquares,
  squareAt,
  tiltOf,
  toGray,
  type Frame,
  type Gray,
  type Model,
  type SquareReading,
} from "./reader";

/** Below this the app asks the person to look again. */
const UNSURE = 0.9;

let modelPromise: Promise<Model> | null = null;
function loadModel(): Promise<Model> {
  const base = `${import.meta.env.BASE_URL}model/`;
  const get = async (name: string) => {
    const r = await fetch(base + name);
    if (!r.ok) throw new Error("The picture reader couldn't load. Reload the page to try again.");
    return r;
  };
  modelPromise ??= Promise.all([get("pieces.json").then((r) => r.json()), get("pieces.bin").then((r) => r.arrayBuffer())])
    .then(([info, bytes]) => decodeModel(info, bytes))
    .catch((e) => {
      modelPromise = null; // allow another try
      throw e;
    });
  return modelPromise;
}

async function loadPicture(file: Blob): Promise<{ gray: Gray; url: string }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Couldn't open this picture. Try a PNG or JPEG.");
  }
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const grayNow = () => toGray(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  let gray = grayNow();
  const tilt = tiltOf(gray);
  if (tilt) {
    // Photos taken by hand are rarely straight, and the reader needs level rows.
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((-tilt * Math.PI) / 180);
    ctx.drawImage(bitmap, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
    gray = grayNow();
  }
  return { gray, url: canvas.toDataURL("image/png") };
}

/** Lets the browser paint "Reading…" before the heavy work starts. */
const paint = () => new Promise((done) => setTimeout(done, 30));

export function PictureImport(props: {
  file: Blob;
  pieceSet: PieceSet;
  onDone: (fen: string) => void;
  onCancel: () => void;
}) {
  const [picture, setPicture] = useState<{ gray: Gray; url: string } | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [found, setFound] = useState(true);
  const [read, setRead] = useState<{ id: number; squares: SquareReading[] } | null>(null);
  const [blackBelow, setBlackBelow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);

  const readFrame = async (gray: Gray, f: Frame, guessSide: boolean) => {
    const id = ++run.current;
    try {
      const model = await loadModel();
      await paint();
      if (run.current !== id) return;
      const squares = readSquares(model, gray, f);
      if (guessSide) setBlackBelow(blackIsBelow(squares));
      setRead({ id, squares });
    } catch (e) {
      if (run.current === id) setError(e instanceof Error ? e.message : "Something went wrong while reading.");
    }
  };

  useEffect(() => {
    let live = true;
    setPicture(null);
    setRead(null);
    setError(null);
    (async () => {
      try {
        const loaded = await loadPicture(props.file);
        if (!live) return;
        setPicture(loaded);
        await paint();
        if (!live) return;
        const { width: w, height: h } = loaded.gray;
        const board = findBoard(loaded.gray);
        const side = Math.min(w, h) * 0.9;
        const f = board ?? { x: (w - side) / 2, y: (h - side) / 2, w: side, h: side };
        setFound(!!board);
        setFrame(f);
        if (board) await readFrame(loaded.gray, f, true);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "Couldn't open this picture.");
      }
    })();
    return () => {
      live = false;
      run.current++;
    };
  }, [props.file]);

  const { placement, unsure } = useMemo(() => {
    const placement: Placement = {};
    const unsure: string[] = [];
    read?.squares.forEach((s, q) => {
      const square = squareAt(q, blackBelow);
      if (s.piece) placement[square] = s.piece;
      if (s.confidence < UNSURE) unsure.push(square);
    });
    return { placement, unsure };
  }, [read, blackBelow]);

  const view = picture && frame && (
    <PictureFrame
      url={picture.url}
      width={picture.gray.width}
      height={picture.gray.height}
      frame={frame}
      onChange={setFrame}
      onRelease={(f) => {
        setFound(true);
        void readFrame(picture.gray, f, !read);
      }}
    />
  );

  if (read)
    return (
      <Editor
        key={`${read.id}-${blackBelow}`}
        start={{ placement, turn: null, castling: "" }}
        unsure={unsure}
        flipped={blackBelow}
        pieceSet={props.pieceSet}
        onDone={props.onDone}
        onCancel={props.onCancel}
      >
        <h2>Compare with your picture</h2>
        {view}
        <p className="hint">If the frame doesn't match the board, drag its corners. The app reads the picture again.</p>
        <fieldset>
          <legend>Who is at the bottom of the picture?</legend>
          {[false, true].map((black) => (
            <label key={String(black)}>
              <input type="radio" name="below" checked={blackBelow === black} onChange={() => setBlackBelow(black)} />
              {black ? "Black" : "White"}
            </label>
          ))}
        </fieldset>
      </Editor>
    );

  return (
    <main className="reading">
      <p className={error ? "problem" : "status"} role="status">
        {error ?? (found ? "Reading your picture…" : "Couldn't find the board. Drag the frame's corners onto its edges.")}
      </p>
      {!error && view}
      <button onClick={props.onCancel}>Cancel</button>
    </main>
  );
}

const CORNERS = [
  ["top left", 0, 0],
  ["top right", 1, 0],
  ["bottom left", 0, 1],
  ["bottom right", 1, 1],
] as const;

function PictureFrame(props: {
  url: string;
  width: number;
  height: number;
  frame: Frame;
  onChange: (f: Frame) => void;
  onRelease: (f: Frame) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { width, height, frame: f } = props;

  const moved = (right: number, bottom: number, x: number, y: number): Frame => {
    const least = 40;
    const px = Math.min(width, Math.max(0, x));
    const py = Math.min(height, Math.max(0, y));
    const x1 = right ? f.x : Math.min(px, f.x + f.w - least);
    const x2 = right ? Math.max(px, f.x + least) : f.x + f.w;
    const y1 = bottom ? f.y : Math.min(py, f.y + f.h - least);
    const y2 = bottom ? Math.max(py, f.y + least) : f.y + f.h;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  };
  const at = (e: PointerEvent, right: number, bottom: number) => {
    const r = box.current!.getBoundingClientRect();
    return moved(right, bottom, ((e.clientX - r.left) / r.width) * width, ((e.clientY - r.top) / r.height) * height);
  };

  return (
    <div className="picture" ref={box}>
      <img src={props.url} alt="Your picture" draggable={false} />
      <div
        className="frame"
        style={{
          left: `${(f.x / width) * 100}%`,
          top: `${(f.y / height) * 100}%`,
          width: `${(f.w / width) * 100}%`,
          height: `${(f.h / height) * 100}%`,
        }}
      />
      {CORNERS.map(([name, right, bottom]) => (
        <button
          key={name}
          className="corner"
          aria-label={`Move ${name} corner`}
          style={{ left: `${((f.x + right * f.w) / width) * 100}%`, top: `${((f.y + bottom * f.h) / height) * 100}%` }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) props.onChange(at(e, right, bottom));
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) props.onRelease(at(e, right, bottom));
          }}
          onKeyDown={(e) => {
            const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
            if (!d) return;
            e.preventDefault();
            e.stopPropagation();
            const step = e.shiftKey ? 10 : 2;
            props.onChange(moved(right, bottom, f.x + right * f.w + d[0] * step, f.y + bottom * f.h + d[1] * step));
          }}
          onKeyUp={(e) => {
            if (e.key.startsWith("Arrow")) props.onRelease(f);
          }}
        />
      ))}
    </div>
  );
}
