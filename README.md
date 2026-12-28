# Chess Reader

Use it at https://hhu007.github.io/chess-reader/ (published from `main` on every push).

A chess board that runs in the browser, in three tabs that each keep their own board:

1. **Diagram**: read a position from a picture or the camera and play it out.
2. **PGN**: open a file, browse and search its games, and play through them.
3. **Play**: start from the opening or a position you set up.

On every tab you can move both sides, play against Stockfish, or turn the engine on for hints, and add the
game to the end of a collection: Tactics, Positional, Opening or Endgame. The collections are kept in the browser
(IndexedDB, `src/myFiles.ts`), because a web page can't add to a file on the phone. The PGN tab saves copies.

On an iPhone, Share > Add to Home Screen installs it as an app. The installed app keeps its own files, apart
from Safari's. `scripts/make-icons.mjs` draws its icons.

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
straight above, one per picture; photos of real boards won't work. Pictures up to about 10° crooked are
straightened first.

To retrain, for example after adding piece styles in `training/boards.py`:

    python3 -m venv training/.venv
    training/.venv/bin/pip install torch numpy pillow fonttools
    node training/render-svgs.mjs
    cd training && .venv/bin/python train.py --boards 8000 --workers 8 --export ../public/model

`--holdout plain,menlo` measures how well it reads styles it never saw. The generator uses fonts
that come with macOS. `tests/fixtures/woodcut-diagram.png` is a test picture; don't train on it.

Stockfish (GPL v3) runs as a separate worker, copied from the `stockfish` npm package into
`public/engine` on install. Follow its license if you distribute the app.
