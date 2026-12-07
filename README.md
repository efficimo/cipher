# @efficimo/cipher

[![npm version](https://img.shields.io/npm/v/@efficimo/cipher)](https://www.npmjs.com/package/@efficimo/cipher)
[![license](https://img.shields.io/npm/l/@efficimo/cipher)](./LICENSE)
[![types](https://img.shields.io/npm/types/@efficimo/cipher)](https://www.npmjs.com/package/@efficimo/cipher)

Cryptographic primitives for the browser and Node.js — AES-256-GCM vaults, RSA-OAEP key wrapping, PBKDF2 key derivation, WebAuthn PRF and persistent keys, with an observable lock state.

Built on the [Web Crypto API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API). No external crypto dependencies.

## Installation

```bash
npm install @efficimo/cipher
```

Requires Node.js 20 or later, or a browser with the Web Crypto API.

`@efficimo/observable` is a peer dependency — `AESVault` and `RSAKeyPair` expose their state through it:

```bash
npm install @efficimo/observable
```

## Usage

### AESVault — symmetric encryption with observable lock state

`AESVault` holds an AES-256-GCM key in memory and exposes an `ObservableValue<boolean>` that components can subscribe to — no polling, no manual event listeners.

```ts
import { AESVault } from "@efficimo/cipher";

const vault = await AESVault.generate();

vault.isUnlocked.subscribe((unlocked) => {
  console.log("vault is", unlocked ? "open" : "locked");
}); // fires immediately with true

const blob = await vault.encrypt("top secret"); // base64: IV followed by ciphertext
await vault.decrypt(blob); // "top secret"

vault.lock(); // → subscriber fires with false
await vault.encrypt("anything"); // rejects: AESVault is locked
```

`lock()` is one-way: it drops the key, it does not stash it away. To work with the vault again, build a new one from the key material — `AESVault.import()`, `AESVault.fromKey()` or `RSAKeyPair.unwrapKey()`.

A key can be moved between vaults, as long as it was generated as extractable:

```ts
const exported = await vault.export(); // base64 raw key
const clone = await AESVault.import(exported);
```

### Password-derived vaults

```ts
import { AESVault, deriveKey, generateSalt } from "@efficimo/cipher";

const salt = generateSalt();
const key = await deriveKey("my-passphrase", salt);
const vault = AESVault.fromKey(key);

const blob = await vault.encrypt("sensitive data");
```

The salt is not secret, but you need it to re-derive the same key — store it next to the ciphertext:

```ts
const stored = { salt: btoa(String.fromCharCode(...salt)), blob };
```

Keys returned by `deriveKey()` are non-extractable, so `export()` on such a vault rejects with an `InvalidAccessError`. Use `AESVault.generate()` when the key has to leave the vault.

### Key rotation

```ts
const oldVault = AESVault.fromKey(await deriveKey("old-passphrase", oldSalt));

const newSalt = generateSalt();
const newVault = AESVault.fromKey(await deriveKey("new-passphrase", newSalt));

const rotated = await newVault.encrypt(await oldVault.decrypt(blob));
oldVault.lock();
```

### RSAKeyPair — key wrapping and portable private keys

`RSAKeyPair` encrypts short payloads directly, and wraps an `AESVault`'s key so that bulk data stays under AES while only the key travels under RSA.

```ts
import { AESVault, RSAKeyPair } from "@efficimo/cipher";

const pair = await RSAKeyPair.generate();
const vault = await AESVault.generate();
const blob = await vault.encrypt("bulk data");

// wrap the AES key under the RSA public key
const wrapped = await pair.wrapKey(vault);

// later, wherever the private key is available
const restored = await pair.unwrapKey(wrapped);
await restored.decrypt(blob); // "bulk data"
```

The private key can be persisted under a password and reloaded on top of a public-only pair:

```ts
const locked = await pair.lockPrivateKey("passphrase"); // { salt, iv, wrappedKey }

const reopened = await RSAKeyPair.fromPublicKey(pair.publicKey);
reopened.hasPrivateKey.getValue(); // false

await reopened.unlockPrivateKey(locked, "passphrase");
reopened.hasPrivateKey.getValue(); // true → subscribers fire
```

`encrypt()` goes through RSA-OAEP with a 2048-bit modulus and SHA-256, which caps a single payload at **190 bytes**. Anything larger belongs in an `AESVault` whose key you wrap with `wrapKey()`.

### The `Cipher` interface

`AESVault`, `RSAKeyPair` and `FileCipher` all implement `Cipher<string, string>`, so you can type parameters against the capability rather than the implementation:

```ts
import type { Cipher } from "@efficimo/cipher";

async function saveNote(cipher: Cipher, text: string) {
  return cipher.encrypt(text);
}
```

`FileCipher` wraps any `Cipher` — a thin, named layer for document payloads:

```ts
import { FileCipher } from "@efficimo/cipher";

const file = FileCipher.from(vault);
const blob = await file.encrypt(JSON.stringify(doc));
```

### WebAuthn PRF — biometric key derivation

Imported from `@efficimo/cipher/webauthn`. Authenticating with the same credential always produces the same `CryptoKey` — without ever storing the key. Registering a new credential gives a new key.

```ts
import { AESVault } from "@efficimo/cipher";
import { BiometricAuth, isBiometricSupported } from "@efficimo/cipher/webauthn";

if (await isBiometricSupported()) {
  const auth = new BiometricAuth();

  // First time: register
  const credential = await auth.register({ userId: "u1", userName: "alice" });

  // Subsequent visits: authenticate → open a vault on the derived key
  const key = await auth.authenticate(credential.id);
  const vault = AESVault.fromKey(key);

  const blob = await vault.encrypt("biometric-protected data");
}
```

Credential metadata (ID, user name, display name, creation date) is stored in `localStorage`. The key itself is never stored.

> **Browser support:** `isBiometricSupported()` relies on `PublicKeyCredential.getClientCapabilities()` (Chrome and Edge 133+, Firefox 135+, Safari 17.4+): it answers `true` only when the browser reports `extension:prf`, and `false` elsewhere. Whether PRF actually works also depends on the operating system and the authenticator. Always call `isBiometricSupported()` before showing a biometric option, and fall back to password-based `deriveKey()` otherwise.

### Persistent keys — one key per device or per host, created once

`PersistentKey` reads a key from a `KeyStore`, or generates it and stores it the first time. `get()` keeps the result, so the store is read once per `PersistentKey`. Concurrent writers — two tabs, two processes — always end up with the same key: the store's `createIfAbsent()` is atomic and returns the key already stored instead of overwriting it, so no lock is needed.

In the browser, `IndexedDbKeyStore` (from `@efficimo/cipher/key-store/indexeddb`) stores the `CryptoKey` itself: it stays **non-extractable**, a script running in the page can use it but never read it.

```ts
import { PersistentKey } from "@efficimo/cipher";
import { IndexedDbKeyStore } from "@efficimo/cipher/key-store/indexeddb";

const isKeyPair = (value: unknown): value is CryptoKeyPair =>
  typeof value === "object" &&
  value !== null &&
  "privateKey" in value &&
  value.privateKey instanceof CryptoKey &&
  "publicKey" in value &&
  value.publicKey instanceof CryptoKey;

const deviceKey = new PersistentKey(
  new IndexedDbKeyStore({ databaseName: "my-app/device-key", isStoredKey: isKeyPair }),
  () =>
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]),
);

const { privateKey } = await deviceKey.get(); // generated once, then read back
```

In Node.js, `FileKeyStore` (from `@efficimo/cipher/key-store/file`) writes the key to a file through a `KeyCodec`. A file cannot hold a `CryptoKey`, so the key must be generated **extractable** — `encode()` rejects any other — and `jwkKeyCodec()` / `jwkKeyPairCodec()` export it as JWK, then import it back with the private key non-extractable: the key in memory cannot be exported, but the file holds it. The file is created with mode `0600` (its directory with `0700`); wrap the codec in `encryptedKeyCodec()` to encrypt it at rest. A corrupt file makes `read()` reject: the store never replaces a key it cannot read.

```ts
import {
  AESVault,
  type EcdsaKeyAlgorithm,
  PersistentKey,
  encryptedKeyCodec,
  jwkKeyPairCodec,
} from "@efficimo/cipher";
import { FileKeyStore } from "@efficimo/cipher/key-store/file";

const ECDSA_P256: EcdsaKeyAlgorithm = { name: "ECDSA", namedCurve: "P-256" };

// base64 raw AES-256 key, created once with `await (await AESVault.generate()).export()`
const keyEncryptionVault = await AESVault.import(process.env.KEY_ENCRYPTION_KEY ?? "", false);

const hostKey = new PersistentKey(
  new FileKeyStore({
    path: "/var/lib/my-app/host.key",
    codec: encryptedKeyCodec(jwkKeyPairCodec(ECDSA_P256), keyEncryptionVault),
  }),
  () => crypto.subtle.generateKey(ECDSA_P256, true, ["sign", "verify"]),
);
```

`MemoryKeyStore` keeps the key for as long as the store object lives: for tests, or for server-side rendering where nothing must persist. Any other storage implements `KeyStore` — two methods, `read()` and `createIfAbsent()`.

## API

### Core — `@efficimo/cipher`

```ts
function generateSalt(): Uint8Array;

function deriveKey(
  password: string,
  salt: Uint8Array,
  options?: { iterations?: number; hash?: "SHA-256" | "SHA-512" },
): Promise<CryptoKey>;

class AESVault implements Cipher<string, string> {
  constructor(key: CryptoKey);

  static generate(extractable?: boolean): Promise<AESVault>; // default: true
  static import(base64: string, extractable?: boolean): Promise<AESVault>; // default: true
  static fromKey(key: CryptoKey): AESVault;

  readonly isUnlocked: ObservableValue<boolean>;

  lock(): void; // drops the key, emits false
  export(): Promise<string>; // base64 raw key (extractable keys only)
  encrypt(data: string): Promise<string>; // base64: IV + ciphertext
  decrypt(blob: string): Promise<string>;
}

class RSAKeyPair implements Cipher<string, string> {
  static generate(): Promise<RSAKeyPair>; // RSA-OAEP 2048, SHA-256
  static fromPublicKey(jwk: JsonWebKey): Promise<RSAKeyPair>;

  readonly publicKey: JsonWebKey;
  readonly hasPrivateKey: ObservableValue<boolean>;

  encrypt(data: string): Promise<string>; // ≤ 190 bytes
  decrypt(blob: string): Promise<string>;

  wrapKey(vault: AESVault): Promise<string>;
  unwrapKey(wrapped: string): Promise<AESVault>;

  lockPrivateKey(password: string): Promise<WrappedPrivateKey>;
  unlockPrivateKey(
    params: WrappedPrivateKey,
    password: string,
    extractable?: boolean, // default: false
  ): Promise<void>;
}

class FileCipher implements Cipher<string, string> {
  static from(cipher: Cipher<string, string>): FileCipher;

  encrypt(content: string): Promise<string>;
  decrypt(blob: string): Promise<string>;
}
```

### WebAuthn — `@efficimo/cipher/webauthn`

```ts
function isBiometricSupported(): Promise<boolean>;

class BiometricAuth {
  register(options: {
    userId: string;
    userName: string;
    displayName?: string;
    rpName?: string;
  }): Promise<CredentialInfo>;

  authenticate(credentialId: string): Promise<CryptoKey>;
  listCredentials(): CredentialInfo[];
  removeCredential(credentialId: string): void;
}
```

### Persistent keys — `@efficimo/cipher`, `@efficimo/cipher/key-store/*`

```ts
class PersistentKey<StoredKey> {
  constructor(store: KeyStore<StoredKey>, generate: () => Promise<StoredKey>);
  get(): Promise<StoredKey>; // memoised; a failure is retried on the next call
}

function getOrCreatePersistentKey<StoredKey>(
  store: KeyStore<StoredKey>,
  generate: () => Promise<StoredKey>,
): Promise<StoredKey>;

class MemoryKeyStore<StoredKey> implements KeyStore<StoredKey> {}

// @efficimo/cipher/key-store/indexeddb — browser
class IndexedDbKeyStore<StoredKey> implements KeyStore<StoredKey> {
  constructor(options: {
    databaseName: string;
    objectStoreName?: string; // default: "keys" — added to an existing database by raising its version
    entryName?: string; // default: "current"
    isStoredKey: (storedValue: unknown) => storedValue is StoredKey; // an invalid entry is replaced
    indexedDB?: IDBFactory; // default: globalThis.indexedDB
  });
}

// @efficimo/cipher/key-store/file — Node.js
class FileKeyStore<StoredKey> implements KeyStore<StoredKey> {
  constructor(options: { path: string; codec: KeyCodec<StoredKey> }); // a corrupt file throws
}

function jwkKeyCodec(algorithm: KeyImportAlgorithm): KeyCodec<CryptoKey>; // decodes non-extractable
function jwkKeyPairCodec(algorithm: KeyPairAlgorithm): KeyCodec<CryptoKeyPair>; // private key non-extractable
function encryptedKeyCodec<StoredKey>(
  codec: KeyCodec<StoredKey>,
  cipher: Cipher<string, string>,
): KeyCodec<StoredKey>;
```

### Types

```ts
interface Cipher<TData = string, TPayload = string> {
  encrypt(data: TData): Promise<TPayload>;
  decrypt(payload: TPayload): Promise<TData>;
}

interface WrappedPrivateKey {
  salt: string; // base64 — PBKDF2 salt
  iv: string; // base64 — AES-GCM initialisation vector
  wrappedKey: string; // base64 — PKCS8 private key, wrapped
}

interface KeyDerivationOptions {
  iterations?: number; // default: 600_000
  hash?: "SHA-256" | "SHA-512"; // default: "SHA-256"
}

interface KeyStore<StoredKey> {
  read(): Promise<StoredKey | null>;
  createIfAbsent(candidate: StoredKey): Promise<StoredKey>; // never overwrites a stored key
}

interface KeyCodec<StoredKey> {
  encode(key: StoredKey): Promise<string>;
  decode(encoded: string): Promise<StoredKey>;
}

type HashName = "SHA-256" | "SHA-384" | "SHA-512";

type EcdsaKeyAlgorithm = { name: "ECDSA"; namedCurve: "P-256" | "P-384" | "P-521" };
type RsaKeyAlgorithm = { name: "RSA-PSS" | "RSASSA-PKCS1-v1_5" | "RSA-OAEP"; hash: HashName };
type Ed25519KeyAlgorithm = { name: "Ed25519" };

// ECDH and X25519 are left out: their public key declares no usage
type KeyPairAlgorithm = EcdsaKeyAlgorithm | RsaKeyAlgorithm | Ed25519KeyAlgorithm;

type SecretKeyAlgorithm =
  | { name: "HMAC"; hash: HashName; length?: number }
  | { name: "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW" };

type KeyImportAlgorithm = KeyPairAlgorithm | SecretKeyAlgorithm;

interface CredentialInfo {
  id: string; // credential ID (base64url)
  userName: string;
  displayName: string;
  createdAt: number; // Unix timestamp
}
```

## Security notes

- **PBKDF2 iterations:** 600 000 (OWASP 2024 recommendation), for both `deriveKey()` and `lockPrivateKey()`.
- **Derived keys are non-extractable:** `deriveKey()` sets `extractable: false` — they cannot leave SubtleCrypto.
- **IV is never reused:** every `encrypt()` draws a fresh 96-bit IV from `crypto.getRandomValues()` and prefixes it to the ciphertext.
- **Keys stay out of the public API:** vault keys live in a module-level `WeakMap`, never as a property — `lock()` deletes the entry.
- **PRF salt is fixed per application:** the same eval salt ensures deterministic key derivation across sessions.
- **Persistent keys on disk are weaker than in IndexedDB:** with the JWK codecs, the private key loaded by `FileKeyStore` cannot be exported, but anyone who can read the file has the key. Keep it at `0600`, or encrypt it with `encryptedKeyCodec()` and a key that does not live next to it.
- **Broadcasts / shared secrets:** this library handles single-recipient encryption. For group or broadcast scenarios, symmetric key distribution is the caller's responsibility.

## Publish

Released from GitHub Actions by pushing a tag `v<version>`: no npm token, with
[provenance](https://docs.npmjs.com/generating-provenance-statements). `package.json` stays at
`0.0.0`; the workflow takes the version from the tag, lints, type-checks, tests, builds, checks
that the built package imports in ESM and CommonJS, then publishes.

```bash
git tag -s v0.1.1 -m "v0.1.1" && git push origin v0.1.1
```

The package must have this repository's `publish.yml` workflow declared as its **Trusted
Publisher** on npmjs.com (package settings → Trusted publishing).

## License

MIT
