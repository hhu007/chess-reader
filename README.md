# Chess Reader

A chess board that runs in the browser: read a position from a screenshot or diagram, move pieces, set up positions, open and save FEN/PGN,
analyze with Stockfish or play against it.

    npm install
    npm run dev      # then open http://localhost:5173
    npm run phone    # open it on a phone on the same Wi-Fi: use the Network address it prints
    npm test
    npm run build    # static site in dist/

## Picture reader

`src/reader.ts` finds the board, cuts it into 64 squares and runs a small neural network
(`public/model`) on each one. Pictures never leave the browser. It reads flat boards seen from
straight above, one per picture; photos of real boards won't work.

To retrain, for example after adding piece styles in `training/boards.py`:

    python3 -m venv training/.venv
    training/.venv/bin/pip install torch numpy pillow fonttools
    node training/render-svgs.mjs
    cd training && .venv/bin/python train.py --boards 8000 --workers 8 --export ../public/model

`--holdout plain,menlo` measures how well it reads styles it never saw. The generator uses fonts
that come with macOS. `tests/fixtures/woodcut-diagram.png` is a test picture; don't train on it.

Stockfish (GPL v3) runs as a separate worker, copied from the `stockfish` npm package into
`public/engine` on install. Follow its license if you distribute the app.
