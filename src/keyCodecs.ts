import type { Cipher, KeyCodec } from "./types.ts";

type HashName = "SHA-256" | "SHA-384" | "SHA-512";

export type EcdsaKeyAlgorithm = { name: "ECDSA"; namedCurve: "P-256" | "P-384" | "P-521" };
export type RsaKeyAlgorithm = {
  name: "RSA-PSS" | "RSASSA-PKCS1-v1_5" | "RSA-OAEP";
  hash: HashName;
};
export type Ed25519KeyAlgorithm = { name: "Ed25519" };

/** ECDH and X25519 are left out: their public key declares no usage, which importStoredKey refuses. */
export type KeyPairAlgorithm = EcdsaKeyAlgorithm | RsaKeyAlgorithm | Ed25519KeyAlgorithm;

export type SecretKeyAlgorithm =
  | { name: "HMAC"; hash: HashName; length?: number }
  | { name: "AES-GCM" | "AES-CBC" | "AES-CTR" | "AES-KW" };

export type KeyImportAlgorithm = KeyPairAlgorithm | SecretKeyAlgorithm;

function isJsonWebKey(value: unknown): value is JsonWebKey {
  return typeof value === "object" && value !== null && "kty" in value;
}

function readKeyUsages(jwk: JsonWebKey): KeyUsage[] {
  if (jwk.key_ops === undefined || jwk.key_ops.length === 0) {
    throw new Error("The stored key declares no key_ops");
  }
  return jwk.key_ops as KeyUsage[];
}

function importStoredKey(
  jwk: JsonWebKey,
  algorithm: KeyImportAlgorithm,
  extractable: boolean,
): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, algorithm, extractable, readKeyUsages(jwk));
}

function parseJson(encoded: string): unknown {
  try {
    return JSON.parse(encoded);
  } catch {
    throw new Error("The stored key is not valid JSON");
  }
}

/** Encodes an extractable key; decoding gives it back non-extractable. */
export function jwkKeyCodec(algorithm: KeyImportAlgorithm): KeyCodec<CryptoKey> {
  return {
    async encode(key) {
      return JSON.stringify(await crypto.subtle.exportKey("jwk", key));
    },
    async decode(encoded) {
      const jwk = parseJson(encoded);
      if (!isJsonWebKey(jwk)) throw new Error("The stored key is not a JSON Web Key");
      return importStoredKey(jwk, algorithm, false);
    },
  };
}

/** Encodes a key pair whose private key is extractable; decoding gives the private key back non-extractable. */
export function jwkKeyPairCodec(algorithm: KeyPairAlgorithm): KeyCodec<CryptoKeyPair> {
  return {
    async encode({ privateKey, publicKey }) {
      return JSON.stringify({
        privateKey: await crypto.subtle.exportKey("jwk", privateKey),
        publicKey: await crypto.subtle.exportKey("jwk", publicKey),
      });
    },
    async decode(encoded) {
      const storedPair = parseJson(encoded);
      if (
        typeof storedPair !== "object" ||
        storedPair === null ||
        !("privateKey" in storedPair) ||
        !("publicKey" in storedPair) ||
        !isJsonWebKey(storedPair.privateKey) ||
        !isJsonWebKey(storedPair.publicKey)
      ) {
        throw new Error("The stored key pair is malformed");
      }
      return {
        privateKey: await importStoredKey(storedPair.privateKey, algorithm, false),
        publicKey: await importStoredKey(storedPair.publicKey, algorithm, true),
      };
    },
  };
}

export function encryptedKeyCodec<StoredKey>(
  codec: KeyCodec<StoredKey>,
  cipher: Cipher<string, string>,
): KeyCodec<StoredKey> {
  return {
    async encode(key) {
      return cipher.encrypt(await codec.encode(key));
    },
    async decode(encoded) {
      return codec.decode(await cipher.decrypt(encoded));
    },
  };
}
