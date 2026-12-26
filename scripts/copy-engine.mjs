// The browser loads Stockfish as a separate worker file, so it has to be served from public/.
import { copyFileSync, mkdirSync } from "node:fs";
const root = new URL("..", import.meta.url);
const out = new URL("public/engine/", root);
mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ["bin/stockfish-19-lite-single.js", "stockfish-19-lite-single.js"],
  ["bin/stockfish-19-lite-single.wasm", "stockfish-19-lite-single.wasm"],
  ["bin/stockfish-19-asm.js", "stockfish-19-asm.js"], // for iPhones before iOS 16.4
  ["Copying.txt", "LICENSE.txt"],
]) copyFileSync(new URL(`node_modules/stockfish/${from}`, root), new URL(to, out));
