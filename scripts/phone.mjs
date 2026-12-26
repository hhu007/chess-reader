// Builds the app and serves it over https to phones on the same Wi-Fi.
// Safari turns off its fast compiler on plain http pages, which makes reading a picture take
// over 20 seconds instead of under one. The certificate is made here and never leaves this computer.
import { execFileSync } from "node:child_process";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const addresses = Object.values(networkInterfaces())
  .flat()
  .filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254."))
  .map((a) => a.address);
if (!addresses.length) {
  console.error("This computer isn't on a network. Connect to Wi-Fi and try again.");
  process.exit(1);
}

const dir = `${root}.cert`;
mkdirSync(dir, { recursive: true, mode: 0o700 });
const names = ["DNS:localhost", ...addresses.map((a) => `IP:${a}`)].join(",");
// Keep the last certificate while it still fits, so the phone only has to accept it once.
const stillGood = () => {
  try {
    const cert = new X509Certificate(readFileSync(`${dir}/cert.pem`));
    return cert.checkPrivateKey(createPrivateKey(readFileSync(`${dir}/key.pem`))) &&
      new Date(cert.validTo).getTime() > Date.now() + 86_400_000 && addresses.every((a) => cert.checkIP(a));
  } catch {
    return false;
  }
};
if (!stillGood()) execFileSync("openssl", [
  "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=Chess Reader (local)",
  "-addext", `subjectAltName=${names}`, "-addext", "extendedKeyUsage=serverAuth",
  "-keyout", `${dir}/key.pem`, "-out", `${dir}/cert.pem`,
], { stdio: "ignore" });

await build({ root, logLevel: "warn" });
await preview({
  root,
  logLevel: "warn",
  preview: {
    host: true, port: 4173, strictPort: true,
    https: { key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) },
  },
});
console.log("\nOn your phone, on the same Wi-Fi, open:\n");
for (const a of addresses) console.log(`  https://${a}:4173/`);
console.log("\nSafari will warn that the connection isn't private, because this computer made its own certificate.");
console.log("Tap Show Details, then visit this website. Press Control-C here to stop.\n");
