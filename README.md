# Chess Reader

Use it at https://hhu007.github.io/chess-reader/ (published from `main` on every push).

A chess board that runs in the browser: read a position from a screenshot or diagram, move pieces, set up positions, open and save FEN/PGN,
analyze with Stockfish or play against it. The engine is off until you turn it on. PGN files with many games can be browsed and searched.

    npm install
    npm run dev      # then open http://localhost:5173
    npm run phone    # open it on a phone on the same Wi-Fi: use the https address it prints
    npm test
    npm run build    # static site in dist/

`npm run phone` makes its own certificate, so Safari warns that the connection isn't private: tap
Show Details, then visit this website. It uses https because Safari turns off its fast compiler on
plain http pages, which makes reading a picture take over 20 seconds.

The build targets Safari 15. Before iOS 16.4, Safari can't run the normal Stockfish, so those phones
get a slower, weaker JavaScript build.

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
