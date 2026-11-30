// Firebase web configuration.
//
// Paste the values from: Firebase console > Project settings > General >
// "Your apps" > (your web app) > SDK setup and configuration > Config.
//
// NOTE: These values are NOT secret. They only identify your Firebase project
// and are safe in a public GitHub repo. Real protection comes from
// Firebase Auth + Firestore security rules.
//
// All Firebase imports in this project use the same CDN version (10.12.2).
// If you change it, change it in every js/*.js file.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

// Exported because users.js needs it for a secondary app instance.
export const firebaseConfig = {
  apiKey: "AIzaSyBOcgY7xLkNOJttWlr3ixsWKhu6eAnRYic",
  authDomain: "routemap-6a7ce.firebaseapp.com",
  projectId: "routemap-6a7ce",
  storageBucket: "routemap-6a7ce.firebasestorage.app",
  messagingSenderId: "109431694402",
  appId: "1:109431694402:web:0105ef0b8ff80427b739db",
  measurementId: "G-MJENTW9J8R"
};
// The single main Firebase app instance used by the whole site.
export const app = initializeApp(firebaseConfig);

// True once real values have been pasted in above.
export const isConfigured = !firebaseConfig.apiKey.startsWith("YOUR_");
