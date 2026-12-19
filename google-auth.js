const GOOGLE_CLIENT_ID = '558338316693-mcepg85vgb72m8p1jn0dfba72ng4i6if.apps.googleusercontent.com';
const GOOGLE_SCOPES = 'https://www.googleapis.com/auth/drive.file';
const AUTH_SESSION_KEY = 'ck_gis_session_v1';

class AuthExpiredError extends Error {
  constructor(msg = 'Sesi Google berakhir. Ketuk untuk sambung ulang.') {
    super(msg);
    this.name = 'AuthExpiredError';
  }
}

const GoogleAuth = (() => {
  let tokenClient = null;
  let accessToken = '';
  let expiresAt = 0;
  let pendingPromise = null;
  let onSessionExpiredCb = null;

  try {
    const saved = JSON.parse(sessionStorage.getItem(AUTH_SESSION_KEY) || 'null');
    if (saved && saved.accessToken && saved.expiresAt > Date.now() + 60000) {
      accessToken = saved.accessToken;
      expiresAt = saved.expiresAt;
    }
  } catch (e) {}

  function isReady() {
    return Boolean(window.google && google.accounts && google.accounts.oauth2);
  }

  function init({ onSessionExpired } = {}) {
    onSessionExpiredCb = onSessionExpired || onSessionExpiredCb || null;
    if (!isReady()) {
      throw new Error('SDK Google Identity Services belum selesai dimuat.');
    }
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: GOOGLE_SCOPES,
      callback: (resp) => {
        const resolver = pendingPromise;
        pendingPromise = null;
        if (resp.error) {
          if (resolver) resolver.reject(new Error(resp.error_description || resp.error));
          return;
        }
        accessToken = resp.access_token;
        expiresAt = Date.now() + Math.max(0, (Number(resp.expires_in) || 3600) - 60) * 1000;
        try {
          sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify({ accessToken, expiresAt }));
        } catch (e) {}
        if (resolver) resolver.resolve(accessToken);
      },
      error_callback: (err) => {
        const resolver = pendingPromise;
        pendingPromise = null;
        if (resolver) {
          const msg = err && err.type === 'popup_closed'
            ? 'Login dibatalkan (jendela ditutup).'
            : 'Popup login diblokir browser. Izinkan popup lalu coba lagi.';
          resolver.reject(new Error(msg));
        }
      }
    });
  }

  function hasValidToken() {
    return Boolean(accessToken && Date.now() < expiresAt);
  }

  function getToken() {
    return hasValidToken() ? accessToken : '';
  }

  function signIn(promptMode = 'select_account') {
    if (GOOGLE_CLIENT_ID.startsWith('GANTI_DENGAN_')) {
      return Promise.reject(new Error('558338316693-mcepg85vgb72m8p1jn0dfba72ng4i6if.apps.googleusercontent.com'));
    }
    if (!tokenClient) init({ onSessionExpired: onSessionExpiredCb });
    return new Promise((resolve, reject) => {
      pendingPromise = { resolve, reject };
      tokenClient.requestAccessToken({ prompt: promptMode });
    });
  }

  function clearSession() {
    accessToken = '';
    expiresAt = 0;
    try { sessionStorage.removeItem(AUTH_SESSION_KEY); } catch (e) {}
  }

  function signOut() {
    const tokenToRevoke = accessToken;
    clearSession();
    try { localStorage.removeItem('ck_active_spreadsheet_id'); } catch (e) {}
    return new Promise((resolve) => {
      if (tokenToRevoke && isReady()) {
        google.accounts.oauth2.revoke(tokenToRevoke, () => resolve());
      } else {
        resolve();
      }
    });
  }

  async function fetchWithAuth(url, options = {}, retries = 2) {
    if (!hasValidToken()) {
      clearSession();
      if (onSessionExpiredCb) onSessionExpiredCb();
      throw new AuthExpiredError();
    }

    const headers = Object.assign({}, options.headers || {}, {
      Authorization: `Bearer ${accessToken}`
    });

    const res = await fetch(url, Object.assign({}, options, { headers }));

    if (res.status === 401) {
      clearSession();
      if (onSessionExpiredCb) onSessionExpiredCb();
      throw new AuthExpiredError();
    }

    if ((res.status === 429 || res.status === 503) && retries > 0) {
      const waitMs = (3 - retries) * 1200;
      await new Promise((r) => setTimeout(r, waitMs));
      return fetchWithAuth(url, options, retries - 1);
    }

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        detail = (errJson.error && errJson.error.message) || detail;
      } catch (e) {}
      throw new Error(detail);
    }

    return res.status === 204 ? null : res.json();
  }

  return {
    isReady,
    init,
    hasValidToken,
    getToken,
    signIn,
    signOut,
    clearSession,
    fetchWithAuth
  };
})();
