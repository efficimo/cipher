// @vitest-environment node
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileKeyStore } from "../FileKeyStore.ts";
import { type EcdsaKeyAlgorithm, jwkKeyPairCodec } from "../keyCodecs.ts";
import { getOrCreatePersistentKey } from "../PersistentKey.ts";
import type { KeyCodec } from "../types.ts";

const ECDSA_P256: EcdsaKeyAlgorithm = { name: "ECDSA", namedCurve: "P-256" };

const textCodec: KeyCodec<string> = {
  encode: async (key) => key,
  decode: async (encoded) => encoded,
};

function generateSigningKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(ECDSA_P256, true, ["sign", "verify"]);
}

describe("FileKeyStore", () => {
  let directory: string;
  let keyPath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "cipher-key-store-"));
    keyPath = join(directory, "nested", "device.key");
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("reads nothing before the key is created", async () => {
    expect(await new FileKeyStore({ path: keyPath, codec: textCodec }).read()).toBeNull();
  });

  it("writes the key readable by its owner only and leaves no temporary file", async () => {
    const store = new FileKeyStore({ path: keyPath, codec: textCodec });
    expect(await store.createIfAbsent("first")).toBe("first");

    expect((await stat(keyPath)).mode & 0o777).toBe(0o600);
    expect(await readdir(join(directory, "nested"))).toEqual(["device.key"]);
    expect(await store.read()).toBe("first");
  });

  it("never overwrites an existing key", async () => {
    const store = new FileKeyStore({ path: keyPath, codec: textCodec });
    await store.createIfAbsent("first");
    expect(await store.createIfAbsent("second")).toBe("first");
  });

  it("gives every concurrent writer the same key", async () => {
    const stores = Array.from(
      { length: 8 },
      () => new FileKeyStore({ path: keyPath, codec: jwkKeyPairCodec(ECDSA_P256) }),
    );
    const keyPairs = await Promise.all(
      stores.map((store) => getOrCreatePersistentKey(store, generateSigningKeyPair)),
    );
    const publicKeys = await Promise.all(
      keyPairs.map(({ publicKey }) => crypto.subtle.exportKey("jwk", publicKey)),
    );

    expect(new Set(publicKeys.map((jwk) => jwk.x)).size).toBe(1);
    expect(keyPairs.every(({ privateKey }) => !privateKey.extractable)).toBe(true);
  });

  it("surfaces a corrupt key file instead of replacing the key", async () => {
    await new FileKeyStore({ path: keyPath, codec: textCodec }).createIfAbsent("seed");
    await writeFile(keyPath, "corrupt");
    await expect(
      new FileKeyStore({ path: keyPath, codec: jwkKeyPairCodec(ECDSA_P256) }).read(),
    ).rejects.toThrow("not valid JSON");
  });
});
