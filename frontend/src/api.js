const envApiUrl = typeof import.meta !== "undefined" ? import.meta.env?.VITE_API_URL : undefined;
const API_URL = envApiUrl || "http://localhost:5000/api";

export const SESSION_EXPIRED_MESSAGE = "Your session has expired. Please log in again.";
const SESSION_EXPIRED_STORAGE_KEY = "vitalis_session_expired_notice";

const PUBLIC_AUTH_PATHS = new Set([
  "/auth/login",
  "/auth/register",
  "/auth/verify-email",
  "/auth/resend-verification",
  "/auth/exchange",
  "/auth/google/url",
]);

let sessionGeneration = 0;
let sessionExpiredHandler = null;
let memorySessionExpiredNotice = "";

function getLocalStore() {
  return typeof globalThis !== "undefined" && globalThis.localStorage ? globalThis.localStorage : null;
}

function getSessionStore() {
  return typeof globalThis !== "undefined" && globalThis.sessionStorage ? globalThis.sessionStorage : null;
}

export function getToken() {
  return getLocalStore()?.getItem("token") || null;
}

/**
 * Decodes a JWT payload purely for client-side expiry UX.
 * Backend verification always remains authoritative.
 */
export function decodeJwtPayload(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    let jsonStr;
    if (typeof atob === "function") {
      const binary = atob(padded);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      jsonStr = new TextDecoder().decode(bytes);
    } else if (typeof Buffer !== "undefined") {
      jsonStr = Buffer.from(padded, "base64").toString("utf8");
    } else {
      return null;
    }

    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isTokenExpired(token, nowMs = Date.now()) {
  const payload = decodeJwtPayload(token);
  if (!payload) return true;
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) return true;
    return nowMs >= payload.exp * 1000;
  }
  return false;
}

export function setSessionExpiredMessage(message = SESSION_EXPIRED_MESSAGE) {
  memorySessionExpiredNotice = message || "";
  try {
    const store = getSessionStore();
    if (store) {
      if (message) store.setItem(SESSION_EXPIRED_STORAGE_KEY, message);
      else store.removeItem(SESSION_EXPIRED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access failures in constrained environments
  }
}

export function clearSessionExpiredMessage() {
  setSessionExpiredMessage("");
}

export function consumeSessionExpiredMessage() {
  let msg = memorySessionExpiredNotice;
  memorySessionExpiredNotice = "";
  try {
    const store = getSessionStore();
    if (store) {
      const stored = store.getItem(SESSION_EXPIRED_STORAGE_KEY);
      if (stored) {
        msg = stored;
      }
      store.removeItem(SESSION_EXPIRED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access failures
  }
  return msg || "";
}

export function setSessionExpiredHandler(handler) {
  sessionExpiredHandler = typeof handler === "function" ? handler : null;
  return () => {
    if (sessionExpiredHandler === handler) {
      sessionExpiredHandler = null;
    }
  };
}

function isPublicAuthPath(path) {
  if (typeof path !== "string") return false;
  const cleanPath = path.split("?")[0];
  return PUBLIC_AUTH_PATHS.has(cleanPath);
}

function triggerSessionExpiryRedirect() {
  setSessionExpiredMessage(SESSION_EXPIRED_MESSAGE);
  if (sessionExpiredHandler) {
    sessionExpiredHandler(SESSION_EXPIRED_MESSAGE);
    return;
  }

  if (typeof window !== "undefined" && window.location) {
    const pathname = window.location.pathname || "";
    if (!["/login", "/register", "/verify-email"].includes(pathname)) {
      window.location.assign("/login");
    }
  }
}

export async function api(path, { method = "GET", body, headers: customHeaders } = {}) {
  const headers = { "Content-Type": "application/json", ...customHeaders };
  const requestGeneration = sessionGeneration;
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (netErr) {
    const err = new Error("Network error or server unreachable. Please check your connection.");
    err.isNetworkError = true;
    err.status = 0;
    throw err;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errorMsg =
      data.error?.message ||
      (typeof data.error === "string" ? data.error : null) ||
      `Request failed (${res.status})`;

    // Handle 401 strictly for authenticated non-login requests still matching the current session generation.
    // Prevents delayed 401s from an earlier session from logging out a newly established session.
    if (
      res.status === 401 &&
      Boolean(token) &&
      !isPublicAuthPath(path) &&
      requestGeneration === sessionGeneration &&
      getToken() === token
    ) {
      logout();
      triggerSessionExpiryRedirect();
      const expiredErr = new Error(SESSION_EXPIRED_MESSAGE);
      expiredErr.status = 401;
      expiredErr.isSessionExpired = true;
      expiredErr.code = data.code || data.error?.code;
      expiredErr.response = { status: res.status, data };
      throw expiredErr;
    }

    const err = new Error(errorMsg);
    err.status = res.status;
    err.code = data.code || data.error?.code;
    err.requestId = data.requestId || data.error?.requestId;
    err.response = { status: res.status, data };
    throw err;
  }
  return data;
}

api.get = (path, options) => api(path, { method: "GET", ...options }).then((data) => ({ data }));
api.post = (path, body, options) => api(path, { method: "POST", body, ...options }).then((data) => ({ data }));
api.patch = (path, body, options) => api(path, { method: "PATCH", body, ...options }).then((data) => ({ data }));
api.delete = (path, options) => api(path, { method: "DELETE", ...options }).then((data) => ({ data }));

export function saveSession(token, user) {
  sessionGeneration += 1;
  clearSessionExpiredMessage();
  const store = getLocalStore();
  if (!store) return;
  store.setItem("token", token);
  store.setItem("user", JSON.stringify(user));
}

export function getUser() {
  const store = getLocalStore();
  if (!store) return null;
  const raw = store.getItem("user");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.role) {
      logout();
      return null;
    }
    return parsed;
  } catch {
    logout();
    return null;
  }
}

export function getValidSession(nowMs = Date.now()) {
  const store = getLocalStore();
  if (!store) {
    return { valid: false, expired: false, user: null, token: null };
  }

  const rawToken = store.getItem("token");
  const rawUser = store.getItem("user");

  if (!rawToken && !rawUser) {
    return { valid: false, expired: false, user: null, token: null };
  }

  const user = getUser();
  if (!rawToken || !user || isTokenExpired(rawToken, nowMs)) {
    logout();
    return { valid: false, expired: true, user: null, token: null };
  }

  return { valid: true, expired: false, user, token: rawToken };
}

export function logout() {
  sessionGeneration += 1;
  const store = getLocalStore();
  if (!store) return;
  store.removeItem("token");
  store.removeItem("user");
}
