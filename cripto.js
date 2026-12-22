const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const un = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const RSA = { name:'RSA-OAEP', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256' };
async function kek(pass, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'}, k, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
}
export async function createKeys(pass) {
  const k = await crypto.subtle.generateKey(RSA, true, ['encrypt','decrypt']);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const wr = await crypto.subtle.encrypt({name:'AES-GCM',iv}, await kek(pass,salt), await crypto.subtle.exportKey('pkcs8', k.privateKey));
  return { pub: b64(await crypto.subtle.exportKey('spki', k.publicKey)), wr: b64(wr), s: b64(salt), v: b64(iv) };
}
export async function openResult(pass, d) {
  const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:un(d.iv)}, await kek(pass,un(d.salt)), un(d.wrapped));
  const k = await crypto.subtle.importKey('pkcs8', raw, RSA, false, ['decrypt']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:'RSA-OAEP'}, k, un(d.result)));
}
