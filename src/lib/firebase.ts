import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Firebase client config is public by design — it ships in the bundle and the
// protection comes from Firestore rules, not from hiding these values.
const firebaseConfig = {
  apiKey: import.meta.env.PUBLIC_FIREBASE_API_KEY,
  authDomain: import.meta.env.PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.PUBLIC_FIREBASE_APP_ID,
};

const app: FirebaseApp = getApps().length
  ? getApps()[0]
  : initializeApp(firebaseConfig);

// App Check must be activated before any Firestore read, or the first query
// races the attestation token and gets rejected once enforcement is on.
// The `!SSR` guard keeps it out of Node: Astro evaluates this module while
// prerendering, and app-check has no Node build.
const recaptchaSiteKey = import.meta.env.PUBLIC_RECAPTCHA_SITE_KEY ?? '';
if (!import.meta.env.SSR && recaptchaSiteKey) {
  // Dynamic import on purpose: if app-check fails to load or changes shape,
  // the rest of the module (db, auth, every page using it) keeps working.
  import('firebase/app-check')
    .then(({ initializeAppCheck, ReCaptchaEnterpriseProvider }) => {
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
    })
    .catch((error) => console.error('App Check failed to initialise', error));
}

export const db = getFirestore(app);
export const auth = getAuth(app);
