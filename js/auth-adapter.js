/**
 * AstraAuthAdapter — SSO-Ready Authentication Adapter for LYRA Portal.
 *
 * Modes:
 * - "local_hash": Verifies NIDN or NUPTK + password offline/static via Web Crypto PBKDF2-SHA256
 *   against data/auth_directory.json (byte-for-byte identical to scripts/build_auth_directory.py).
 * - "astra_sso": Reserved interface for future Laravel ASTRA SSO token exchange.
 *
 * SECURITY: Never embeds password hints, raw passwords, or NIDN/NUPTK directories in code.
 */

const DEFAULT_ITERATIONS = 100_000;
const textEncoder = new TextEncoder();

export function normalizeIdentifier(identifier) {
  return String(identifier ?? "").trim().replace(/[\s-]+/g, "");
}

function getSubtleCrypto() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API (crypto.subtle) tidak tersedia pada konteks browser ini.");
  }
  return subtle;
}

function bytesToHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function constantTimeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function pbkdf2Sha256Hex(secretMaterial, saltMaterial, iterations = DEFAULT_ITERATIONS) {
  const subtle = getSubtleCrypto();
  const keyMaterial = await subtle.importKey(
    "raw",
    textEncoder.encode(secretMaterial),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derivedBits = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: textEncoder.encode(saltMaterial),
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return bytesToHex(derivedBits);
}

export async function deriveUserHash(identifier, directorySalt, iterations = DEFAULT_ITERATIONS) {
  const cleanId = normalizeIdentifier(identifier);
  return pbkdf2Sha256Hex(cleanId, String(directorySalt), iterations);
}

export async function deriveVerifierHash(
  identifier,
  password,
  directorySalt,
  userSalt,
  iterations = DEFAULT_ITERATIONS
) {
  const cleanId = normalizeIdentifier(identifier);
  return pbkdf2Sha256Hex(`${cleanId}:${password}`, `${directorySalt}:${userSalt}`, iterations);
}

function findMatchingCredential(entries, userHash) {
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    if (constantTimeEqualHex(item.user_hash, userHash)) {
      return {
        entry: item,
        credential: {
          user_salt: item.user_salt,
          verifier_hash: item.verifier_hash,
        },
      };
    }
    if (Array.isArray(item.alt_credentials)) {
      for (const alt of item.alt_credentials) {
        if (alt && constantTimeEqualHex(alt.user_hash, userHash)) {
          return {
            entry: item,
            credential: {
              user_salt: alt.user_salt,
              verifier_hash: alt.verifier_hash,
            },
          };
        }
      }
    }
  }
  return null;
}

export async function verifyAgainstDirectory(directoryPayload, usernameIdentifier, password) {
  const identifier = normalizeIdentifier(usernameIdentifier);
  const pwd = String(password ?? "");
  if (!identifier || !pwd) {
    return { ok: false, error: "NIDN / NUPTK dan kata sandi wajib diisi." };
  }
  if (!directoryPayload || !Array.isArray(directoryPayload.entries) || !directoryPayload.salt) {
    return { ok: false, error: "Format direktori autentikasi tidak valid." };
  }

  const iterations = Number(directoryPayload.iterations) || DEFAULT_ITERATIONS;
  const userHash = await deriveUserHash(identifier, directoryPayload.salt, iterations);
  const matched = findMatchingCredential(directoryPayload.entries, userHash);

  if (!matched || !matched.credential?.user_salt || !matched.credential?.verifier_hash) {
    return { ok: false, error: "NIDN / NUPTK atau kata sandi tidak sesuai." };
  }

  const candidateVerifier = await deriveVerifierHash(
    identifier,
    pwd,
    directoryPayload.salt,
    matched.credential.user_salt,
    iterations
  );
  if (!constantTimeEqualHex(candidateVerifier, matched.credential.verifier_hash)) {
    return { ok: false, error: "NIDN / NUPTK atau kata sandi tidak sesuai." };
  }

  return {
    ok: true,
    profile: {
      name: matched.entry.name || "Dosen ITB Asia",
      prodi: matched.entry.prodi || "",
      fakultas: matched.entry.fakultas || "",
      role: matched.entry.role || "lecturer",
    },
  };
}

export class AstraAuthAdapter {
  /**
   * @param {Object} options
   * @param {"local_hash"|"astra_sso"} [options.mode="local_hash"]
   * @param {string} [options.directoryUrl="data/auth_directory.json"]
   * @param {string|null} [options.ssoEndpoint=null]
   * @param {string} [options.storageKey="lyra_astra_session_v1"]
   */
  constructor({
    mode = "local_hash",
    directoryUrl = "data/auth_directory.json",
    ssoEndpoint = null,
    storageKey = "lyra_astra_session_v1",
  } = {}) {
    this.mode = mode;
    this.directoryUrl = directoryUrl;
    this.ssoEndpoint = ssoEndpoint;
    this.storageKey = storageKey;
    this._directoryCache = null;
    this._memorySession = null;
  }

  _readStorage() {
    if (!globalThis.sessionStorage) {
      return this._memorySession;
    }
    try {
      const raw = globalThis.sessionStorage.getItem(this.storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return this._memorySession;
    }
  }

  _writeStorage(session) {
    this._memorySession = session;
    try {
      if (session) {
        globalThis.sessionStorage?.setItem(this.storageKey, JSON.stringify(session));
      } else {
        globalThis.sessionStorage?.removeItem(this.storageKey);
      }
    } catch {
      // Fallback to in-memory session when storage is restricted
    }
  }

  getSession() {
    return this._readStorage();
  }

  isAuthenticated() {
    const sess = this.getSession();
    return Boolean(sess && sess.role === "lecturer" && sess.name);
  }

  async _loadDirectory() {
    if (this._directoryCache) {
      return this._directoryCache;
    }
    const resp = await fetch(this.directoryUrl, { cache: "no-store" });
    if (!resp.ok) {
      if (resp.status === 404) {
        throw new Error(
          "Direktori autentikasi dosen (data/auth_directory.json) belum dipublikasikan oleh operator LPPM."
        );
      }
      throw new Error(`Gagal memuat direktori autentikasi (HTTP ${resp.status}).`);
    }
    this._directoryCache = await resp.json();
    return this._directoryCache;
  }

  async login(usernameIdentifier, password) {
    if (this.mode === "astra_sso") {
      if (!this.ssoEndpoint) {
        return { ok: false, error: "Endpoint SSO ASTRA belum dikonfigurasi." };
      }
      const resp = await fetch(this.ssoEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: normalizeIdentifier(usernameIdentifier), password }),
      });
      if (!resp.ok) {
        return { ok: false, error: `Autentikasi SSO ASTRA gagal (HTTP ${resp.status}).` };
      }
      const data = await resp.json();
      const session = {
        name: data.name || "Dosen ITB Asia",
        prodi: data.prodi || "",
        fakultas: data.fakultas || "",
        role: data.role || "lecturer",
        mode: "astra_sso",
        authenticatedAt: new Date().toISOString(),
      };
      this._writeStorage(session);
      return { ok: true, session };
    }

    try {
      const directory = await this._loadDirectory();
      const result = await verifyAgainstDirectory(directory, usernameIdentifier, password);
      if (!result.ok) {
        return result;
      }
      const session = {
        ...result.profile,
        mode: "local_hash",
        authenticatedAt: new Date().toISOString(),
      };
      this._writeStorage(session);
      return { ok: true, session };
    } catch (err) {
      return { ok: false, error: err?.message || "Terjadi kesalahan saat verifikasi akun." };
    }
  }

  logout() {
    this._writeStorage(null);
  }
}
