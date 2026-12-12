import { normalizeConfig } from './config.js';

export const MAX_CONFIG_BYTES = 10 * 1024 * 1024;
export const MAX_ICON_BYTES = 2 * 1024 * 1024;

async function requestJSON(path, options = {}) {
  const init = {
    method: options.method || "GET",
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(options.headers || {})
    },
    body: options.body,
    signal: options.signal
  };

  if (init.body && !init.headers["Content-Type"]) {
    init.headers["Content-Type"] = "application/json";
  }

  const response = await fetch(path, init);
  const rawText = await response.text();

  let payload = {};
  if (rawText) {
    try {
      payload = JSON.parse(rawText);
    } catch (error) {
      if (response.ok) throw new Error('Invalid server response.');
      payload = { message: rawText };
    }
  }

  if (!response.ok) {
    const message = response.status === 413 ? 'Request too large. Remove or shrink embedded icons.'
      : payload?.message || `Request failed (${response.status})`;
    const err = new Error(message);
    err.status = response.status;
    err.payload = payload;
    throw err;
  }

  return payload;
}

async function getConfig() {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const payload = await requestJSON("/api/config", { method: "GET" });
      if (!payload?.revision) throw new Error('Missing dashboard revision.');
      return { config: normalizeConfig(payload.config), revision: payload.revision };
    } catch (error) {
      lastError = error;
      if (error.status && error.status < 500) throw error;
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  }
  throw lastError || new Error("Failed to load startpage config.");
}

async function saveConfig(snapshot) {
  const body = JSON.stringify(snapshot);
  if (new Blob([body]).size > MAX_CONFIG_BYTES) {
    throw Object.assign(new Error('Dashboard exceeds 10 MiB. Remove or shrink embedded icons.'), { status: 413 });
  }
  const payload = await requestJSON("/api/config", { method: "POST", body });
  if (!payload?.ok || !payload.revision) throw new Error('Missing save confirmation.');
  return payload;
}

async function login(username, password) {
  return requestJSON("/api/login", {
    method: "POST",
    body: JSON.stringify({ username, password })
  });
}

async function bootstrapAdmin(username, password) {
  return requestJSON("/api/auth/bootstrap", {
    method: "POST",
    body: JSON.stringify({ username, password })
  });
}

async function logout() {
  const result = await requestJSON("/api/logout", {
    method: "POST",
    body: JSON.stringify({})
  });
  if (!result?.ok) throw new Error('Missing logout confirmation.');
}

async function getAuthStatus() {
  return requestJSON("/api/auth/status", { method: "GET" });
}

async function changePassword(currentPassword, newPassword) {
  return requestJSON("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ currentPassword, newPassword })
  });
}

async function changeUsername(currentPassword, newUsername) {
  return requestJSON("/api/auth/change-username", {
    method: "POST",
    body: JSON.stringify({ currentPassword, newUsername })
  });
}

async function searchIcons(query, limit = 20, context = {}) {
  const trimmed = (query || "").toString().trim();
  const clampedLimit = Math.max(1, Math.min(Number(limit) || 20, 30));
  const params = new URLSearchParams({
    q: trimmed,
    limit: String(clampedLimit)
  });
  if (context?.externalUrl) params.set("externalUrl", String(context.externalUrl));
  if (context?.internalUrl) params.set("internalUrl", String(context.internalUrl));
  return requestJSON(`/api/icons/search?${params.toString()}`, {
    signal: context.signal
  });
}

async function listIconSources(signal) {
  return requestJSON("/api/icons/sources", { signal });
}

async function getIconPreferences(signal) {
  return requestJSON("/api/icons/preferences", { signal });
}

async function saveIconPreferences(enabledProviders) {
  return requestJSON("/api/icons/preferences", {
    method: "POST",
    body: JSON.stringify({
      enabledProviders: Array.isArray(enabledProviders) ? enabledProviders : []
    })
  });
}

async function importIcon(provider, reference, signal) {
  return requestJSON("/api/icons/import", {
    signal,
    method: "POST",
    body: JSON.stringify({
      provider: String(provider || ""),
      reference: String(reference || ""),
      format: "svg"
    })
  });
}

async function fetchVersion() {
  try {
    const payload = await requestJSON('/api/version', { method: 'GET' });
    return payload?.version || '';
  } catch {
    return '';
  }
}

export const api = {
  getConfig,
  saveConfig,
  login,
  bootstrapAdmin,
  logout,
  getAuthStatus,
  changePassword,
  changeUsername,
  listIconSources,
  getIconPreferences,
  saveIconPreferences,
  searchIcons,
  importIcon,
  fetchVersion
};
