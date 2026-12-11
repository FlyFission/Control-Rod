import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { SK_ECDSA_P256, SK_ED25519, SSHSIG_NAMESPACE, wire } from "../src/sshsig.js";

/**
 * A stand-in for a FIDO2 security key: a software key that signs exactly what a security key
 * signs through `ssh-keygen -Y sign` (PROTOCOL.sshsig + PROTOCOL.u2f). The output was checked
 * against OpenSSH 9.6's own `ssh-keygen -Y verify` when this file was written.
 */
export interface FakeSecurityKey {
  type: string;
  blob: Buffer;
  /** The public key line `ssh-keygen` writes to the .pub file. */
  line: string;
  sign(message: Buffer | string, opts?: { flags?: number; counter?: number; namespace?: string; hash?: "sha512" | "sha256"; paddedMpint?: boolean }): string;
}

const s = wire.sshString;

export function fakeSecurityKey(kind: "ed25519" | "ecdsa" = "ed25519", application = "ssh:"): FakeSecurityKey {
  let blob: Buffer, type: string, privateKey: KeyObject;
  if (kind === "ed25519") {
    const pair = generateKeyPairSync("ed25519");
    privateKey = pair.privateKey;
    const x = Buffer.from(pair.publicKey.export({ format: "jwk" }).x!, "base64url");
    type = SK_ED25519;
    blob = Buffer.concat([s(type), s(x), s(application)]);
  } else {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    privateKey = pair.privateKey;
    const jwk = pair.publicKey.export({ format: "jwk" });
    const point = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]);
    type = SK_ECDSA_P256;
    blob = Buffer.concat([s(type), s("nistp256"), s(point), s(application)]);
  }
  let used = 0;
  return {
    type,
    blob,
    line: `${type} ${blob.toString("base64")} test@controlrod`,
    sign(message, opts = {}) {
      const flags = opts.flags ?? 0x05;
      const counter = opts.counter ?? ++used;
      const namespace = opts.namespace ?? SSHSIG_NAMESPACE;
      const hash = opts.hash ?? "sha512";
      const msg = typeof message === "string" ? Buffer.from(message, "utf8") : message;
      const signedData = Buffer.concat([Buffer.from("SSHSIG"), s(namespace), s(""), s(hash), s(createHash(hash).update(msg).digest())]);
      const c = Buffer.alloc(4);
      c.writeUInt32BE(counter, 0);
      const fido = Buffer.concat([createHash("sha256").update(application).digest(), Buffer.from([flags]), c, createHash("sha256").update(signedData).digest()]);
      let inner: Buffer;
      if (kind === "ed25519") inner = sign(null, fido, privateKey);
      else {
        const der = sign("sha256", fido, { key: privateKey, dsaEncoding: "ieee-p1363" });
        const mp = (b: Buffer) => {
          let v = b;
          while (v.length > 1 && v[0] === 0 && !(v[1]! & 0x80)) v = v.subarray(1);
          if (v[0]! & 0x80) v = Buffer.concat([Buffer.from([0]), v]);
          // A longer spelling of the same number (a leading zero it does not need), for the parser's test.
          if (opts.paddedMpint) v = Buffer.concat([Buffer.from([0, 0]), v]);
          return s(v);
        };
        inner = Buffer.concat([mp(der.subarray(0, 32)), mp(der.subarray(32))]);
      }
      const sigBlob = Buffer.concat([s(type), s(inner), Buffer.from([flags]), c]);
      const v = Buffer.alloc(4);
      v.writeUInt32BE(1, 0);
      const raw = Buffer.concat([Buffer.from("SSHSIG"), v, s(blob), s(namespace), s(""), s(hash), s(sigBlob)]);
      const b64 = raw.toString("base64").match(/.{1,70}/g)!.join("\n");
      return `-----BEGIN SSH SIGNATURE-----\n${b64}\n-----END SSH SIGNATURE-----\n`;
    },
  };
}
