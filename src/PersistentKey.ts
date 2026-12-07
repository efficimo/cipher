import type { KeyStore } from "./types.ts";

export async function getOrCreatePersistentKey<StoredKey>(
  store: KeyStore<StoredKey>,
  generate: () => Promise<StoredKey>,
): Promise<StoredKey> {
  return (await store.read()) ?? store.createIfAbsent(await generate());
}

export class PersistentKey<StoredKey> {
  readonly #store: KeyStore<StoredKey>;
  readonly #generate: () => Promise<StoredKey>;
  #pendingKey: Promise<StoredKey> | null = null;

  constructor(store: KeyStore<StoredKey>, generate: () => Promise<StoredKey>) {
    this.#store = store;
    this.#generate = generate;
  }

  get(): Promise<StoredKey> {
    this.#pendingKey ??= getOrCreatePersistentKey(this.#store, this.#generate).catch(
      (error: unknown) => {
        this.#pendingKey = null;
        throw error;
      },
    );
    return this.#pendingKey;
  }
}

export class MemoryKeyStore<StoredKey> implements KeyStore<StoredKey> {
  #storedKey: StoredKey | null = null;

  async read(): Promise<StoredKey | null> {
    return this.#storedKey;
  }

  async createIfAbsent(candidate: StoredKey): Promise<StoredKey> {
    this.#storedKey ??= candidate;
    return this.#storedKey;
  }
}
