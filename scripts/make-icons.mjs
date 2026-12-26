// Draws the Home Screen icons into public/icons, on a Mac: node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const out = new URL("../public/icons/", import.meta.url);
mkdirSync(out, { recursive: true });
// The same white C on the app's background that iPhones made up before there was an icon.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#161c18"/>
  <text x="50" y="72.300" font-family="Helvetica Neue" font-weight="500" font-size="62" text-anchor="middle" fill="#fff">C</text>
</svg>`;
const font = { loadSystemFonts: false, fontFiles: ["/System/Library/Fonts/HelveticaNeue.ttc"] };
for (const size of [180, 192, 512])
  writeFileSync(new URL(`icon-${size}.png`, out), new Resvg(svg, { font, fitTo: { mode: "width", value: size } }).render().asPng());
