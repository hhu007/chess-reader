import type { Color } from "chess.js";
import { useEffect, useRef, useState } from "react";
import { findGames, type PgnEntry } from "./chess";

/** Files can hold hundreds of thousands of games, so only this many are listed at once. */
const SHOWN = 200;

/** Moves between the games of a PGN file that holds more than one. */
export function GameBrowser(props: {
  entries: PgnEntry[];
  index: number;
  /** Whose move it is, or how the game ended. */
  status: string;
  /** The side to move, if the game isn't over. */
  turn: Color | null;
  onStep: (direction: 1 | -1) => void;
  onPick: (index: number) => void;
}) {
  const { entries, index } = props;
  const [open, setOpen] = useState(false);
  const { title, detail } = entries[index];

  return (
    <section className="games" aria-label="Games in this file">
      <div className="games-bar">
        <button onClick={() => props.onStep(-1)} disabled={index === 0} aria-label="Previous game">‹ Prev</button>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          Game {index + 1} of {entries.length} {open ? "▴" : "▾"}
        </button>
        <button onClick={() => props.onStep(1)} disabled={index === entries.length - 1} aria-label="Next game">Next ›</button>
      </div>
      <p className="games-turn" role="status">
        {props.turn && <span className={`side ${props.turn}`} aria-hidden="true" />}
        {props.status}
      </p>
      <p className="games-title"><strong>{title}</strong> {detail}</p>
      {open && (
        <GameList
          entries={entries}
          index={index}
          onPick={(i) => {
            setOpen(false);
            props.onPick(i);
          }}
        />
      )}
    </section>
  );
}

/** Kept apart so that a long file costs nothing while its list is closed. */
function GameList({ entries, index, onPick }: { entries: PgnEntry[]; index: number; onPick: (index: number) => void }) {
  const [query, setQuery] = useState("");
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!list.current) return;
    // Scrolls only the list, not the page.
    const current = list.current.querySelector<HTMLElement>("[aria-current]");
    if (current) list.current.scrollTop = current.offsetTop - list.current.offsetTop - 60;
  }, []);

  const { shown, more } = findGames(entries, query, index, SHOWN);

  return (
    <div className="games-list">
      <input
        aria-label="Search games"
        placeholder="Search by name, event or number"
        value={query}
        autoComplete="off"
        autoCorrect="off"
        onChange={(e) => setQuery(e.target.value)}
      />
      <ol ref={list}>
        {shown.map((i) => ({ ...entries[i], i })).map((e) => (
          <li key={e.i}>
            <button
              aria-current={e.i === index ? "true" : undefined}
              onClick={() => onPick(e.i)}
            >
              <span>{e.i + 1}.</span>
              <span><strong>{e.title}</strong> {e.detail}</span>
            </button>
          </li>
        ))}
      </ol>
      {!shown.length && <p className="hint">No games match.</p>}
      {more && (
        <p className="hint">
          {query.trim() ? `Showing the first ${SHOWN} matches. Type more to narrow them down.` : "Search to find games further away."}
        </p>
      )}
    </div>
  );
}
