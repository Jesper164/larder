// Firebase project settings for sign-in and cloud sync.
// Leave this as null and the app runs exactly as before: data stays on this device, no sign-in button.
// To turn sync on, paste the web app config from Firebase console > Project settings > Your apps.
// These values are not secrets (they identify the project); access is controlled by firestore.rules.
window.LARDER_FIREBASE = null;
/* Example:
window.LARDER_FIREBASE = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  storageBucket: "your-project.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abc123"
};
*/
