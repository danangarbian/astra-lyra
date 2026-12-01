/**
 * AstraAuthAdapter — SSO-Ready Authentication Adapter for LYRA Portal.
 *
 * Modes:
 * - "local_hash": Verifies NUPTK + password offline/static via Web Crypto PBKDF2-SHA256
 *   against data/auth_directory.json (byte-for-byte identical to scripts/build_auth_directory.py).
 * - "astra_sso": Reserved interface for future Laravel ASTRA SSO token exchange.
 *
 * SECURITY: Never embeds password hints, raw passwords, or NUPTK directories in code.
 */

const DEFAULT_ITERATIONS = 100_000;
const textEncoder = new TextEncoder();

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

export async function deriveUserHash(nuptk, directorySalt, iterations = DEFAULT_ITERATIONS) {
  return pbkdf2Sha256Hex(String(nuptk).trim(), String(directorySalt), iterations);
}

export async function deriveVerifierHash(
  nuptk,
  password,
  directorySalt,
  userSalt,
  iterations = DEFAULT_ITERATIONS
) {
  const cleanNuptk = String(nuptk).trim();
  return pbkdf2Sha256Hex(`${cleanNuptk}:${password}`, `${directorySalt}:${userSalt}`, iterations);
}

export async function verifyAgainstDirectory(directoryPayload, usernameNuptk, password) {
  const nuptk = String(usernameNuptk ?? "").trim();
  const pwd = String(password ?? "");
  if (!nuptk || !pwd) {
    return { ok: false, error: "Username (NUPTK) dan kata sandi wajib diisi." };
  }
  if (!directoryPayload || !Array.isArray(directoryPayload.entries) || !directoryPayload.salt) {
    return { ok: false, error: "Format direktori autentikasi tidak valid." };
  }

  const iterations = Number(directoryPayload.iterations) || DEFAULT_ITERATIONS;
  const userHash = await deriveUserHash(nuptk, directoryPayload.salt, iterations);
  const entry = directoryPayload.entries.find((item) => constantTimeEqualHex(item.user_hash, userHash));

  if (!entry) {
    return { ok: false, error: "NUPTK atau kata sandi tidak sesuai." };
  }

  const candidateVerifier = await deriveVerifierHash(
    nuptk,
    pwd,
    directoryPayload.salt,
    entry.user_salt,
    iterations
  );
  if (!constantTimeEqualHex(candidateVerifier, entry.verifier_hash)) {
    return { ok: false, error: "NUPTK atau kata sandi tidak sesuai." };
  }

  return {
    ok: true,
    profile: {
      name: entry.name || "Dosen ITB Asia",
      prodi: entry.prodi || "",
      fakultas: entry.fakultas || "",
      role: entry.role || "lecturer",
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

  async login(usernameNuptk, password) {
    if (this.mode === "astra_sso") {
      if (!this.ssoEndpoint) {
        return { ok: false, error: "Endpoint SSO ASTRA belum dikonfigurasi." };
      }
      const resp = await fetch(this.ssoEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "include",
        body: JSON.stringify({ username: String(usernameNuptk ?? "").trim(), password }),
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
      const result = await verifyAgainstDirectory(directory, usernameNuptk, password);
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
