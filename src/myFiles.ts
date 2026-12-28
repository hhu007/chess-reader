/**
 * The person's own collections. A web page can't add to a file in the phone's Files app, so the games
 * are kept in the browser, one record each: saving only ever adds a record.
 */
export const MY_FILES = ["myTactics", "myPositional", "myOpening", "myEndgame"] as const;
export type MyFile = (typeof MY_FILES)[number];
/** The name people see. The stored names keep their "my", so that games saved under them stay. */
export const shownName = (file: MyFile) => file.slice(2);
export type MyGames = Record<MyFile, string[]>;

export const noGames = (): MyGames => ({ myTactics: [], myPositional: [], myOpening: [], myEndgame: [] });

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let database: Promise<IDBDatabase> | null = null;
function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("chess-reader", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("games", { keyPath: "id", autoIncrement: true }).createIndex("file", "file");
    request.onsuccess = () => {
      // iPhones can close the connection while the page is in the background.
      request.result.onclose = () => (database = null);
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((e) => {
    database = null;
    throw e;
  });
  return database;
}

/** Runs `work` and waits until its changes are really stored. */
async function inStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  let tx: IDBTransaction;
  try {
    tx = (await openDatabase()).transaction("games", mode);
  } catch {
    database = null; // The connection was closed; open a new one.
    tx = (await openDatabase()).transaction("games", mode);
  }
  const stored = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
  const [result] = await Promise.all([work(tx.objectStore("games")), stored]);
  return result;
}

export async function readMyGames(): Promise<MyGames> {
  const all = await inStore("readonly", (store) => done<{ file: MyFile; text: string }[]>(store.getAll()));
  const games = noGames();
  for (const { file, text } of all) games[file]?.push(text.replace(`[Event "${file} `, `[Event "${shownName(file)} `));
  return games;
}

/** Adds a game to the end of a file. `write` gets its number there. Returns that number and an id for taking it back. */
export async function addToMyFile(file: MyFile, write: (number: number) => string): Promise<{ id: number; number: number }> {
  // Asks the browser not to clear the games when it runs low on space.
  void navigator.storage?.persist?.().catch(() => {});
  return inStore("readwrite", async (store) => {
    const number = (await done(store.index("file").count(file))) + 1;
    const id = (await done(store.add({ file, text: write(number) }))) as number;
    return { id, number };
  });
}

export const takeBackSaved = (id: number) => inStore("readwrite", (store) => done(store.delete(id)));

/** Hands a PGN file to the person: phones show the share sheet, with Save to Files; computers download it. */
export async function giveFile(name: string, text: string): Promise<void> {
  const file = new File([`${text}\n`], name, { type: "application/x-chess-pgn" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return; // closed without choosing
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
