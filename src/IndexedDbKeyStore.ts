import type { KeyStore } from "./types.ts";

export interface IndexedDbKeyStoreOptions<StoredKey> {
  databaseName: string;
  objectStoreName?: string;
  entryName?: string;
  isStoredKey: (storedValue: unknown) => storedValue is StoredKey;
  indexedDB?: IDBFactory;
}

const DATABASE_VERSION = 1;

function settleRequest<Result>(request: IDBRequest<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function settleTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("Transaction aborted"));
  });
}

/** A CryptoKey survives IndexedDB's structured clone with its extractable flag, unlike any string storage. */
export class IndexedDbKeyStore<StoredKey> implements KeyStore<StoredKey> {
  readonly #databaseName: string;
  readonly #objectStoreName: string;
  readonly #entryName: string;
  readonly #isStoredKey: (storedValue: unknown) => storedValue is StoredKey;
  readonly #indexedDB: IDBFactory | undefined;

  constructor(options: IndexedDbKeyStoreOptions<StoredKey>) {
    this.#databaseName = options.databaseName;
    this.#objectStoreName = options.objectStoreName ?? "keys";
    this.#entryName = options.entryName ?? "current";
    this.#isStoredKey = options.isStoredKey;
    this.#indexedDB = options.indexedDB;
  }

  async read(): Promise<StoredKey | null> {
    return this.#withObjectStore("readonly", async (objectStore) => {
      const storedValue: unknown = await settleRequest(objectStore.get(this.#entryName));
      return this.#isStoredKey(storedValue) ? storedValue : null;
    });
  }

  /** Readwrite transactions on one object store run one at a time, across tabs: the read and the write cannot interleave. */
  async createIfAbsent(candidate: StoredKey): Promise<StoredKey> {
    return this.#withObjectStore("readwrite", (objectStore) => {
      let keptKey = candidate;
      const readRequest = objectStore.get(this.#entryName);
      readRequest.onsuccess = () => {
        const storedValue: unknown = readRequest.result;
        if (this.#isStoredKey(storedValue)) {
          keptKey = storedValue;
        } else {
          objectStore.put(candidate, this.#entryName);
        }
      };
      return settleTransaction(objectStore.transaction).then(() => keptKey);
    });
  }

  async #withObjectStore<Result>(
    mode: IDBTransactionMode,
    operate: (objectStore: IDBObjectStore) => Promise<Result>,
  ): Promise<Result> {
    const database = await this.#openDatabase();
    try {
      return await operate(
        database.transaction(this.#objectStoreName, mode).objectStore(this.#objectStoreName),
      );
    } finally {
      database.close();
    }
  }

  #openDatabase(): Promise<IDBDatabase> {
    const factory = this.#indexedDB ?? globalThis.indexedDB;
    if (factory === undefined) throw new Error("IndexedDB is not available in this environment");
    const openRequest = factory.open(this.#databaseName, DATABASE_VERSION);
    openRequest.onupgradeneeded = () => openRequest.result.createObjectStore(this.#objectStoreName);
    return settleRequest(openRequest);
  }
}
