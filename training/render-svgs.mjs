// Draws the app's two piece sets as black-on-white masks for the training generator.
// The React components are rendered to SVG text, then to PNG.
import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const out = new URL("data/svg/", import.meta.url);
mkdirSync(out, { recursive: true });
const vite = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const { pieceSets } = await vite.ssrLoadModule("/src/pieces.tsx");
for (const [set, pieces] of Object.entries(pieceSets))
  for (const [code, draw] of Object.entries(pieces)) {
    let svg = renderToStaticMarkup(draw());
    if (!svg.includes("xmlns=")) svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
    // Pure black and white make the line and fill masks easy to separate.
    svg = svg.replaceAll("#fff6e0", "#fff").replaceAll("#4a2c12", "#000")
      .replaceAll("#3b2116", "#000").replaceAll("#160a05", "#000").replaceAll("#d9a86c", "#fff");
    const png = new Resvg(svg, { fitTo: { mode: "width", value: 160 } }).render().asPng();
    writeFileSync(new URL(`${set}-${code}.png`, out), png);
  }
await vite.close();
