import { describe, expect, it, vi } from "vitest";
import { getOrCreatePersistentKey, MemoryKeyStore, PersistentKey } from "../PersistentKey.ts";

describe("getOrCreatePersistentKey", () => {
  it("generates and stores a key when the store is empty", async () => {
    const store = new MemoryKeyStore<string>();
    expect(await getOrCreatePersistentKey(store, async () => "generated")).toBe("generated");
    expect(await store.read()).toBe("generated");
  });

  it("returns the stored key without generating one", async () => {
    const store = new MemoryKeyStore<string>();
    await store.createIfAbsent("stored");
    const generate = vi.fn(async () => "generated");
    expect(await getOrCreatePersistentKey(store, generate)).toBe("stored");
    expect(generate).not.toHaveBeenCalled();
  });

  it("keeps the first key when two writers race", async () => {
    const store = new MemoryKeyStore<string>();
    const keys = await Promise.all([
      getOrCreatePersistentKey(store, async () => "first"),
      getOrCreatePersistentKey(store, async () => "second"),
    ]);
    expect(keys).toEqual(["first", "first"]);
  });
});

describe("PersistentKey", () => {
  it("generates once for concurrent callers", async () => {
    const generate = vi.fn(async () => "generated");
    const persistentKey = new PersistentKey(new MemoryKeyStore<string>(), generate);
    expect(await Promise.all([persistentKey.get(), persistentKey.get()])).toEqual([
      "generated",
      "generated",
    ]);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("retries after a failed generation", async () => {
    const generate = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce("generated");
    const persistentKey = new PersistentKey(new MemoryKeyStore<string>(), generate);
    await expect(persistentKey.get()).rejects.toThrow("unavailable");
    expect(await persistentKey.get()).toBe("generated");
  });
});
