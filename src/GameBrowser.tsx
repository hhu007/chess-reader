import { useEffect, useRef, useState } from "react";
import type { PgnEntry } from "./chess";

/** Enough to scroll through; beyond this, searching is quicker and keeps phones fast. */
const SHOWN = 200;

/** Moves between the games of a PGN file that holds more than one. */
export function GameBrowser(props: {
  entries: PgnEntry[];
  index: number;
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

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = entries
    .map((e, i) => ({ ...e, i }))
    .filter((e) => {
      const text = `${e.i + 1} ${e.title} ${e.detail}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  // Without a search, start the shown part near the current game.
  const from = words.length ? 0 : Math.max(0, Math.min(index - SHOWN / 2, found.length - SHOWN));
  const shown = found.slice(from, from + SHOWN);

  return (
    <div className="games-list">
      <input
        aria-label="Search games"
        placeholder="Search by player, event or year"
        value={query}
        autoComplete="off"
        autoCorrect="off"
        onChange={(e) => setQuery(e.target.value)}
      />
      <ol ref={list}>
        {shown.map((e) => (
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
      {!found.length && <p className="hint">No games match.</p>}
      {found.length > SHOWN && (
        <p className="hint">Showing {SHOWN} of {found.length} games. Search to find the others.</p>
      )}
    </div>
  );
}
