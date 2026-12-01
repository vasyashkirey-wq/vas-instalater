// Генерує ключі для сповіщень на телефон (один раз).
// Запуск: node tools/vapid-keys.mjs
// Обидва значення вставте в Cloudflare → Settings → Variables and Secrets.
const { subtle } = globalThis.crypto;
const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const raw = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
const jwk = await subtle.exportKey("jwk", kp.privateKey);
const b64u = (u8) => Buffer.from(u8).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
console.log("VAPID_PUBLIC  =", b64u(raw));
console.log("VAPID_PRIVATE =", jwk.d, "  (тип Secret)");
