/// <reference types="node" />
import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { KeyCodec, KeyStore } from "./types.ts";

export interface FileKeyStoreOptions<StoredKey> {
  path: string;
  codec: KeyCodec<StoredKey>;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

async function readFileIfPresent(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) return null;
    throw error;
  }
}

/** The key lies on disk as the codec encodes it: readable by the owner only, encrypted only through encryptedKeyCodec. */
export class FileKeyStore<StoredKey> implements KeyStore<StoredKey> {
  readonly #path: string;
  readonly #codec: KeyCodec<StoredKey>;

  constructor(options: FileKeyStoreOptions<StoredKey>) {
    this.#path = options.path;
    this.#codec = options.codec;
  }

  async read(): Promise<StoredKey | null> {
    const encoded = await readFileIfPresent(this.#path);
    return encoded === null ? null : this.#codec.decode(encoded);
  }

  /** Resolves with the decoded file, so the key in memory is the one on disk, non-extractable when the codec says so. */
  async createIfAbsent(candidate: StoredKey): Promise<StoredKey> {
    const encoded = await this.#codec.encode(candidate);
    await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.#path}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, encoded, { mode: 0o600, flag: "wx" });
    try {
      // Atomic and complete, unlike writeFile "wx", whose half-written file a reader could decode.
      await link(temporaryPath, this.#path);
    } catch (error) {
      if (!hasErrorCode(error, "EEXIST")) throw error;
    } finally {
      await unlink(temporaryPath);
    }
    return this.#codec.decode(await readFile(this.#path, "utf8"));
  }
}
