/* Dérivation du code PIN (identique au serveur : PBKDF2-SHA256, 100 000 itérations). */
const ITER = 100000;
const hexToBytes = h => new Uint8Array(h.match(/../g).map(b => parseInt(b, 16)));
const bytesToHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export function cryptoAvailable() { return !!(window.crypto && crypto.subtle); }

export async function pbkdf2Hex(secret, saltHex) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(secret)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hexToBytes(saltHex), iterations: ITER }, key, 256);
  return bytesToHex(bits);
}

/** Vérifie le PIN hors connexion contre l'empreinte téléchargée, et calcule la clé de synchronisation. */
export async function verifyPin(agent, pin) {
  if (!agent.pin_hash || !agent.pin_salt) return null;
  const h = await pbkdf2Hex(pin, agent.pin_salt);
  if (h !== agent.pin_hash) return null;
  return pbkdf2Hex(pin, agent.auth_salt);
}

export async function sha256Hex(s) {
  return bytesToHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s))));
}
export const randomHex = (n = 16) => bytesToHex(crypto.getRandomValues(new Uint8Array(n)));
/** Empreintes d'un nouveau PIN (calculées sur l'appareil : le PIN n'est jamais envoyé). */
export async function pinRecord(pin) {
  const pin_salt = randomHex(16), auth_salt = randomHex(16);
  return { pin_salt, pin_hash: await pbkdf2Hex(pin, pin_salt), auth_salt, auth_hash: await sha256Hex(await pbkdf2Hex(pin, auth_salt)) };
}
