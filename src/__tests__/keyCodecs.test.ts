import { describe, expect, it } from "vitest";
import { AESVault } from "../AESVault.ts";
import { encryptedKeyCodec, jwkKeyCodec, jwkKeyPairCodec } from "../keyCodecs.ts";

const ECDSA_P256: EcKeyImportParams = { name: "ECDSA", namedCurve: "P-256" };
const SIGNATURE: EcdsaParams = { name: "ECDSA", hash: "SHA-256" };
const signedData = new TextEncoder().encode("signed data");

function generateSigningKeyPair(extractable: boolean): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(ECDSA_P256, extractable, ["sign", "verify"]);
}

describe("jwkKeyPairCodec", () => {
  it("decodes a key pair whose private key is non-extractable and still signs", async () => {
    const codec = jwkKeyPairCodec(ECDSA_P256);
    const decoded = await codec.decode(await codec.encode(await generateSigningKeyPair(true)));

    expect(decoded.privateKey.extractable).toBe(false);
    expect(decoded.privateKey.usages).toEqual(["sign"]);
    const signature = await crypto.subtle.sign(SIGNATURE, decoded.privateKey, signedData);
    expect(await crypto.subtle.verify(SIGNATURE, decoded.publicKey, signature, signedData)).toBe(
      true,
    );
  });

  it("refuses to encode a non-extractable private key", async () => {
    const codec = jwkKeyPairCodec(ECDSA_P256);
    await expect(codec.encode(await generateSigningKeyPair(false))).rejects.toThrow();
  });

  it("rejects a malformed key pair", async () => {
    const codec = jwkKeyPairCodec(ECDSA_P256);
    await expect(codec.decode('{"privateKey":{}}')).rejects.toThrow("malformed");
    await expect(codec.decode("not json")).rejects.toThrow("not valid JSON");
  });
});

describe("jwkKeyCodec", () => {
  it("decodes a non-extractable key", async () => {
    const codec = jwkKeyCodec({ name: "HMAC", hash: "SHA-256" });
    const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, [
      "sign",
      "verify",
    ]);
    const decoded = await codec.decode(await codec.encode(key));
    expect(decoded.extractable).toBe(false);
    expect(decoded.usages.sort()).toEqual(["sign", "verify"]);
  });
});

describe("encryptedKeyCodec", () => {
  it("stores no JWK field in clear and decodes with the same vault", async () => {
    const vault = await AESVault.generate();
    const codec = encryptedKeyCodec(jwkKeyPairCodec(ECDSA_P256), vault);
    const encoded = await codec.encode(await generateSigningKeyPair(true));

    expect(encoded).not.toContain('"d"');
    expect((await codec.decode(encoded)).privateKey.extractable).toBe(false);
  });

  it("fails to decode with another vault", async () => {
    const encoded = await encryptedKeyCodec(
      jwkKeyPairCodec(ECDSA_P256),
      await AESVault.generate(),
    ).encode(await generateSigningKeyPair(true));
    const otherCodec = encryptedKeyCodec(jwkKeyPairCodec(ECDSA_P256), await AESVault.generate());
    await expect(otherCodec.decode(encoded)).rejects.toThrow();
  });
});
