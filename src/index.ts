export { AESVault } from "./AESVault.ts";
export { deriveKey, generateSalt } from "./core.ts";
export { FileCipher } from "./FileCipher.ts";
export {
  encryptedKeyCodec,
  jwkKeyCodec,
  jwkKeyPairCodec,
  type KeyImportAlgorithm,
} from "./keyCodecs.ts";
export { getOrCreatePersistentKey, MemoryKeyStore, PersistentKey } from "./PersistentKey.ts";
export { RSAKeyPair } from "./RSAKeyPair.ts";
export type {
  Cipher,
  CredentialInfo,
  KeyCodec,
  KeyDerivationOptions,
  KeyStore,
  WrappedPrivateKey,
} from "./types.ts";
