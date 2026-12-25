import { APP_CONFIG } from '../config.js';

const FIREBASE_SDK_VERSION = '11.3.1';

let authInstance = null;
let dbInstance = null;
let currentUser = null;
let configured = false;

export function isFirebaseConfigured() {
  const cfg = APP_CONFIG.firebase;
  return Boolean(cfg && cfg.apiKey && cfg.projectId && cfg.appId);
}

export async function initFirebase(onAuthChange) {
  configured = isFirebaseConfigured();
  if (!configured) {
    if (typeof onAuthChange === 'function') {
      onAuthChange(null, { mode: 'local-offline' });
    }
    return { configured: false };
  }

  const [{ initializeApp }, authMod, fsMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-firestore.js`)
  ]);

  const app = initializeApp(APP_CONFIG.firebase);
  authInstance = authMod.getAuth(app);

  // Sokongan offline Firestore
  dbInstance = fsMod.initializeFirestore(app, {
    localCache: fsMod.persistentLocalCache({
      tabManager: fsMod.persistentMultipleTabManager()
    })
  });

  authMod.onAuthStateChanged(authInstance, (user) => {
    currentUser = user;
    if (typeof onAuthChange === 'function') {
      onAuthChange(user, { mode: 'firebase' });
    }
  });

  return { configured: true, auth: authInstance, db: dbInstance };
}

export async function signInWithGoogle() {
  if (!configured || !authInstance) {
    throw new Error('Konfigurasi Firebase belum diisi dalam js/config.js. Aplikasi sedang berjalan dalam mod luar talian tempatan.');
  }
  const authMod = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`);
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await authMod.signInWithPopup(authInstance, provider);
  return cred.user;
}

export async function signOutUser() {
  if (!configured || !authInstance) return;
  const authMod = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`);
  await authMod.signOut(authInstance);
}

export function getCurrentUser() {
  return currentUser;
}

export function getFirestoreDb() {
  return dbInstance;
}
