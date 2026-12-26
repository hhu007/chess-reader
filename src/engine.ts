export interface Line {
  rank: number;
  depth: number;
  /** Centipawns from White's point of view. */
  cp?: number;
  /** Moves to mate; positive when White is mating. */
  mate?: number;
  pv: string[];
}

export interface Search {
  startFen: string;
  /** Moves already played, so the engine knows about repetitions. */
  uciMoves: string[];
  whiteToMove: boolean;
  lines: number;
  go: string;
  /** Playing strength. Leave out for full strength. */
  elo?: number;
  onLine?: (line: Line) => void;
  onBest?: (uci: string) => void;
}

export function parseInfo(text: string, whiteToMove: boolean): Line | null {
  const m = /^info .*?\bdepth (\d+)\b.*?\bscore (cp|mate) (-?\d+)( (?:lower|upper)bound)?.*? pv (.+)$/.exec(text);
  if (!m || m[4]) return null;
  const value = Number(m[3]) * (whiteToMove ? 1 : -1);
  return {
    rank: Number(/\bmultipv (\d+)/.exec(text)?.[1] ?? 1),
    depth: Number(m[1]),
    [m[2]]: value,
    pv: m[5].trim().split(/\s+/),
  };
}

export function formatScore(line: Line): string {
  if (line.mate !== undefined) return `${line.mate < 0 ? "-" : ""}M${Math.abs(line.mate)}`;
  const pawns = (line.cp ?? 0) / 100;
  return (pawns > 0 ? "+" : "") + pawns.toFixed(2);
}

/** White's share of the evaluation bar, 0 to 100. */
export function whiteShare(line: Line): number {
  if (line.mate !== undefined) return line.mate > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-0.00368 * (line.cp ?? 0)));
}

type Port = Pick<Worker, "postMessage" | "terminate"> & {
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
};

/**
 * Runs one search at a time. UCI replies carry no id, so a new search must wait
 * for the old one's "bestmove"; otherwise its results would be mixed up.
 */
export class Engine {
  private busy = false;
  private ready = false;
  private current: Search | null = null;
  private next: Search | null = null;

  constructor(
    private worker: Port,
    private onError: (message: string) => void = () => {},
  ) {
    worker.onmessage = (e) => this.receive(String(e.data));
    worker.onerror = () => this.onError("Stockfish couldn't start. Reload the page to try again.");
    worker.postMessage("uci");
  }

  search(s: Search) {
    this.next = s;
    if (this.busy) {
      this.current = null;
      this.worker.postMessage("stop");
    } else this.startNext();
  }

  cancel() {
    this.next = null;
    this.current = null;
    if (this.busy) this.worker.postMessage("stop");
  }

  dispose() {
    this.cancel();
    this.worker.terminate();
  }

  private startNext() {
    if (!this.ready || !this.next) return;
    const s = this.next;
    this.next = null;
    this.current = s;
    this.busy = true;
    const send = (cmd: string) => this.worker.postMessage(cmd);
    send(`setoption name MultiPV value ${s.lines}`);
    send(`setoption name UCI_LimitStrength value ${s.elo ? "true" : "false"}`);
    if (s.elo) send(`setoption name UCI_Elo value ${s.elo}`);
    send(`position fen ${s.startFen}${s.uciMoves.length ? ` moves ${s.uciMoves.join(" ")}` : ""}`);
    send(`go ${s.go}`);
  }

  private receive(text: string) {
    if (text === "uciok") {
      this.ready = true;
      this.startNext();
    } else if (text.startsWith("bestmove")) {
      const done = this.current;
      this.current = null;
      this.busy = false;
      const move = text.split(" ")[1];
      if (done && move && move !== "(none)") done.onBest?.(move);
      this.startNext();
    } else if (this.current?.onLine) {
      const line = parseInfo(text, this.current.whiteToMove);
      if (line) this.current.onLine(line);
    }
  }
}

/** A tiny WebAssembly program with one SIMD instruction. Safari before 16.4 rejects it, and Stockfish's normal build with it. */
const SIMD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11];

/** The plain JavaScript build is much slower, so it is only for browsers that can't run the normal one. */
export const engineFile = (wasm: Pick<typeof WebAssembly, "validate"> | undefined = globalThis.WebAssembly) =>
  wasm?.validate(new Uint8Array(SIMD)) ? "stockfish-19-lite-single.js" : "stockfish-19-asm.js";

export const createEngine = (onError: (message: string) => void) =>
  new Engine(new Worker(`${import.meta.env.BASE_URL}engine/${engineFile()}`), onError);
