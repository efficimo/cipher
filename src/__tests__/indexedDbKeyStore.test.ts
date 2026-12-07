import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { IndexedDbKeyStore } from "../IndexedDbKeyStore.ts";
import { getOrCreatePersistentKey } from "../PersistentKey.ts";

// Node's structured clone drops CryptoKey, so these tests store plain data: browsers keep CryptoKey.
type StoredDeviceKey = { keyId: string };

const isStoredDeviceKey = (storedValue: unknown): storedValue is StoredDeviceKey =>
  typeof storedValue === "object" && storedValue !== null && "keyId" in storedValue;

function createStore(indexedDB: IDBFactory): IndexedDbKeyStore<StoredDeviceKey> {
  return new IndexedDbKeyStore({
    databaseName: "device-key",
    isStoredKey: isStoredDeviceKey,
    indexedDB,
  });
}

describe("IndexedDbKeyStore", () => {
  it("reads nothing before the key is created", async () => {
    expect(await createStore(new IDBFactory()).read()).toBeNull();
  });

  it("never overwrites an existing key", async () => {
    const store = createStore(new IDBFactory());
    expect(await store.createIfAbsent({ keyId: "first" })).toEqual({ keyId: "first" });
    expect(await store.createIfAbsent({ keyId: "second" })).toEqual({ keyId: "first" });
    expect(await store.read()).toEqual({ keyId: "first" });
  });

  it("gives every concurrent writer the same key", async () => {
    const indexedDB = new IDBFactory();
    let generatedCount = 0;
    const keys = await Promise.all(
      Array.from({ length: 8 }, () =>
        getOrCreatePersistentKey(createStore(indexedDB), async () => ({
          keyId: `key-${generatedCount++}`,
        })),
      ),
    );
    expect(new Set(keys.map(({ keyId }) => keyId)).size).toBe(1);
  });

  it("replaces an entry that is not a key", async () => {
    const indexedDB = new IDBFactory();
    const corruptStore = new IndexedDbKeyStore<unknown>({
      databaseName: "device-key",
      isStoredKey: (_storedValue): _storedValue is unknown => false,
      indexedDB,
    });
    await corruptStore.createIfAbsent("not a key");

    const store = createStore(indexedDB);
    expect(await store.read()).toBeNull();
    expect(await store.createIfAbsent({ keyId: "replacement" })).toEqual({ keyId: "replacement" });
  });

  it("honours a custom object store and entry name", async () => {
    const indexedDB = new IDBFactory();
    const store = new IndexedDbKeyStore({
      databaseName: "#api-sdk/deviceKey",
      objectStoreName: "deviceKey",
      entryName: "current",
      isStoredKey: isStoredDeviceKey,
      indexedDB,
    });
    await store.createIfAbsent({ keyId: "legacy" });
    expect(await store.read()).toEqual({ keyId: "legacy" });
  });

  it("creates a new database at version 1", async () => {
    const indexedDB = new IDBFactory();
    await createStore(indexedDB).createIfAbsent({ keyId: "first" });

    const database = await openDatabase(indexedDB, "device-key");
    expect(database.version).toBe(1);
    database.close();
  });

  it("adds its object store to a database that already holds another one", async () => {
    const indexedDB = new IDBFactory();
    const signingKeyStore = createStoreNamed(indexedDB, "signing");
    const encryptionKeyStore = createStoreNamed(indexedDB, "encryption");

    await signingKeyStore.createIfAbsent({ keyId: "signing" });
    expect(await encryptionKeyStore.createIfAbsent({ keyId: "encryption" })).toEqual({
      keyId: "encryption",
    });
    expect(await signingKeyStore.read()).toEqual({ keyId: "signing" });
  });

  it("opens a database already past version 1", async () => {
    const indexedDB = new IDBFactory();
    const existingDatabase = await openDatabase(indexedDB, "device-key", 3, (database) =>
      database.createObjectStore("unrelated"),
    );
    existingDatabase.close();

    const store = createStore(indexedDB);
    expect(await store.createIfAbsent({ keyId: "first" })).toEqual({ keyId: "first" });
    expect(await store.read()).toEqual({ keyId: "first" });
  });

  it("gives the same key to concurrent writers adding their object store", async () => {
    const indexedDB = new IDBFactory();
    const existingDatabase = await openDatabase(indexedDB, "device-key", 1, (database) =>
      database.createObjectStore("unrelated"),
    );
    existingDatabase.close();

    let generatedCount = 0;
    const keys = await Promise.all(
      Array.from({ length: 8 }, () =>
        getOrCreatePersistentKey(createStoreNamed(indexedDB, "signing"), async () => ({
          keyId: `key-${generatedCount++}`,
        })),
      ),
    );
    expect(new Set(keys.map(({ keyId }) => keyId)).size).toBe(1);
  });
});

function createStoreNamed(
  indexedDB: IDBFactory,
  objectStoreName: string,
): IndexedDbKeyStore<StoredDeviceKey> {
  return new IndexedDbKeyStore({
    databaseName: "device-key",
    objectStoreName,
    isStoredKey: isStoredDeviceKey,
    indexedDB,
  });
}

function openDatabase(
  indexedDB: IDBFactory,
  databaseName: string,
  version?: number,
  upgrade?: (database: IDBDatabase) => void,
): Promise<IDBDatabase> {
  const openRequest =
    version === undefined ? indexedDB.open(databaseName) : indexedDB.open(databaseName, version);
  openRequest.onupgradeneeded = () => upgrade?.(openRequest.result);
  return new Promise((resolve, reject) => {
    openRequest.onsuccess = () => resolve(openRequest.result);
    openRequest.onerror = () => reject(openRequest.error);
  });
}
