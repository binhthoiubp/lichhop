const SESSION_KEY = 'qlh_local_sandbox_auth_v1';
const listeners = new Set();

function makeUserObj(saved) {
  if (!saved) return null;
  return {
    uid: saved.uid,
    email: saved.email,
    async getIdToken() {
      return saved.token;
    },
    async getIdTokenResult() {
      return {
        token: saved.token,
        claims: { auth_time: saved.authTime },
      };
    },
  };
}

function loadSaved() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const authInstance = {
  currentUser: makeUserObj(loadSaved()),
};

function notify() {
  listeners.forEach((cb) => cb(authInstance.currentUser));
}

export function getAuth() {
  return authInstance;
}

export function onAuthStateChanged(_auth, cb) {
  listeners.add(cb);
  setTimeout(() => cb(authInstance.currentUser), 10);
  return () => listeners.delete(cb);
}

export async function signInWithEmailAndPassword(_auth, email, password) {
  const res = await fetch('/_local_auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Đăng nhập thất bại');
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
  authInstance.currentUser = makeUserObj(data);
  notify();
  return { user: authInstance.currentUser };
}

export async function signOut() {
  sessionStorage.removeItem(SESSION_KEY);
  authInstance.currentUser = null;
  notify();
}
