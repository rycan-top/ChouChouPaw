#!/usr/bin/env node
/**
 * Generate an Ed25519 keypair for on-demand component manifest signing.
 * - Put the PRIVATE key PEM into GitHub Secret COMPONENT_MANIFEST_SIGNING_KEY.
 * - Put the PUBLIC key (base64, raw 32 bytes) into DEFAULT_COMPONENT_MANIFEST_PUBLIC_KEY_B64
 *   in src/component_manager.js.
 * Never commit the private key.
 */
import crypto from "node:crypto";

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const publicRaw = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
console.log("DEFAULT_COMPONENT_MANIFEST_PUBLIC_KEY_B64 (bake into src/component_manager.js):");
console.log(publicRaw.toString("base64"));
console.log("\nCOMPONENT_MANIFEST_SIGNING_KEY (GitHub Secret, keep private):");
console.log(privateKey.export({ type: "pkcs8", format: "pem" }).toString());
