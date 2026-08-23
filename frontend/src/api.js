const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

function getToken() {
  return localStorage.getItem("token");
}

export async function api(path, { method = "GET", body, headers: customHeaders } = {}) {
  const headers = { "Content-Type": "application/json", ...customHeaders };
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
  localStorage.setItem("token", token);
  localStorage.setItem("user", JSON.stringify(user));
}

export function getUser() {
  const raw = localStorage.getItem("user");
  return raw ? JSON.parse(raw) : null;
}

export function logout() {
  localStorage.removeItem("token");
  localStorage.removeItem("user");
}
