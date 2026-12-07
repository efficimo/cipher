// Importe le paquet construit par son propre nom, comme le ferait un consommateur : en ESM et en
// CommonJS, pour chaque point d'entrée de `exports`. Échoue si un import ne se résout pas (par
// exemple un chemin relatif sans extension dans `dist/esm`).
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const entries = [
  "@efficimo/cipher",
  "@efficimo/cipher/webauthn",
  "@efficimo/cipher/key-store/indexeddb",
  "@efficimo/cipher/key-store/file",
];

for (const entry of entries) {
  const esm = await import(entry);
  const cjs = require(entry);
  if (Object.keys(esm).length === 0 || Object.keys(cjs).length === 0) {
    throw new Error(`${entry}: no export`);
  }
  console.log(`${entry}: ESM and CommonJS OK`);
}
