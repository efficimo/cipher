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
});
