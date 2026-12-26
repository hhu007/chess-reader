import type { ReactNode } from "react";
import { defaultPieces, type PieceRenderObject } from "react-chessboard";

// Flat side profiles based on the 1849 Staunton pattern.
const foot = <path d="M10.5 40h24v-2.4c0-1.7-1.7-2.6-3.6-3.1H14.1c-1.9.5-3.6 1.4-3.6 3.1z" />;
const shapes: Record<string, (detail: string) => ReactNode> = {
  P: () => (
    <>
      <path d="M15 34.5c3-2.5 4.6-6.5 5-12h5c.4 5.5 2 9.5 5 12z" />
      <circle cx="22.5" cy="14.8" r="5.2" />
      <rect x="16.8" y="20" width="11.4" height="2.6" rx="1.3" />
    </>
  ),
  R: (detail) => (
    <>
      <path d="M14.5 34.5c1.8-4 2.3-9 2.3-16.5h11.4c0 7.5.5 12.5 2.3 16.5z" />
      <path d="M13.5 8h4.2v2.6h3V8h3.6v2.6h3V8h4.2v7.5l-2 2.5h-14l-2-2.5z" />
      <path d="M14 15.5h17" fill="none" stroke={detail} />
    </>
  ),
  N: (detail) => (
    <>
      <path d="M14 34.5c0-5 5.8-8 6.2-13-2 1.6-4.6 2-6.4 3.6-1 .9-2.6 1-3.5-.3-.9-1.3-.6-2.6.3-3.7 2-2.6 2.6-5.2 4-7.6.8-1.4 2-2.4 3.4-3.1l.2-4.4 4 3.2c6.6.8 10.3 6.3 10.3 13.3 0 4.5-1.2 8-1.5 12z" />
      <path d="M24 12.5c3.4 1.8 5 5.4 5 10 0 3-.6 5.600-1 8" fill="none" stroke={detail} />
      <circle cx="18.3" cy="14.8" r="1.1" fill={detail} stroke="none" />
    </>
  ),
  B: (detail) => (
    <>
      <path d="M15 34.5c3.4-3 4.900-7 5.200-11.500h4.600c.3 4.500 1.800 8.500 5.200 11.500z" />
      <circle cx="22.5" cy="6" r="1.8" />
      <path d="M22.5 7.500c4 3 5.800 6 5.800 8.800 0 2-1.200 3.400-2.600 4.200h-6.400c-1.400-.8-2.600-2.200-2.600-4.200 0-2.800 1.800-5.800 5.800-8.800z" />
      <path d="M25.300 11.300l-3 5.200" fill="none" stroke={detail} strokeWidth="1.6" />
      <rect x="15.800" y="20.400" width="13.400" height="2.600" rx="1.300" />
    </>
  ),
  Q: () => (
    <>
      <path d="M14.500 34.500c3.600-3.400 5-9 5.200-15h5.600c.2 6 1.600 11.600 5.200 15z" />
      <circle cx="22.500" cy="6.200" r="2" />
      <path d="M17.500 17.300L13.500 8.300l4.200 2.300 2.200-2.500 2.600 2.500 2.600-2.500 2.200 2.500 4.200-2.300-4 9z" />
      <rect x="15.300" y="17.200" width="14.400" height="2.600" rx="1.300" />
    </>
  ),
  K: () => (
    <>
      <path d="M14 34.500c3.900-3.400 5.300-9 5.500-15h6c.2 6 1.600 11.600 5.500 15z" />
      <path d="M21.300 9V6.200h-2.300V3.900h2.300V1.800h2.400v2.100H26v2.300h-2.300V9z" />
      <path d="M17.200 17.300L14.500 9.800c4.700-1.900 11.300-1.900 16 0l-2.700 7.500z" />
      <rect x="15" y="17.200" width="15" height="2.600" rx="1.300" />
    </>
  ),
};

const woods = {
  w: { fill: "#fff6e0", line: "#4a2c12", detail: "#4a2c12" },
  b: { fill: "#3b2116", line: "#160a05", detail: "#d9a86c" },
};

const staunton: PieceRenderObject = {};
for (const color of ["w", "b"] as const)
  for (const type of Object.keys(shapes)) {
    const { fill, line, detail } = woods[color];
    staunton[color + type] = (props) => (
      <svg viewBox="0 0 45 45" width="100%" height="100%" style={props?.svgStyle}>
        <g fill={fill} stroke={line} strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round">
          {foot}
          {shapes[type](detail)}
        </g>
      </svg>
    );
  }

export type PieceSet = "staunton" | "plain";
export const pieceSets: Record<PieceSet, PieceRenderObject> = { staunton, plain: defaultPieces };

export const PIECE_CODES = [..."KQRBNP"];
const NAMES: Record<string, string> = { K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight", P: "pawn" };
export const pieceName = (code: string) => `${code[0] === "w" ? "White" : "Black"} ${NAMES[code[1]]}`;
