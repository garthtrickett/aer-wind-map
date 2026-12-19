const sessionKey = "aer.windy.session";

export const createBackendFetch = (base: string): typeof fetch => {
  let session: string | null = null;
  try { session = sessionStorage.getItem(sessionKey); } catch { /* Storage can be disabled. */ }
  const setSession = (value: string | null) => {
    session = value;
    try {
      if (value) sessionStorage.setItem(sessionKey, value);
      else sessionStorage.removeItem(sessionKey);
    } catch { /* Keep the current session in memory. */ }
  };

  return async (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return fetch(input, init);
    const url = new URL(input, base);
    const headers = new Headers(init?.headers);
    const sent = session;
    if (sent) headers.set("Authorization", `Bearer ${sent}`);
    const response = await fetch(url, { ...init, headers, credentials: "omit", redirect: "error" });
    if (response.ok && url.pathname === "/api/account/confirm-link") {
      const reply = await response.clone().json();
      if (typeof reply.windySession !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(reply.windySession))
        throw new Error("AER could not start a Windy session.");
      setSession(reply.windySession);
    }
    if (sent && sent === session && url.pathname.startsWith("/api/account/")) {
      if (response.status === 401 || (response.ok && url.pathname === "/api/account/logout")) setSession(null);
    }
    return response;
  };
};
