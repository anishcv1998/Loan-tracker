# Loan Tracker accounts

Anyone with the website link can create an account. Sign-up requires email verification. Users can reset their password by email. Firebase Authentication handles credentials. The app checks the verified account on the server before serving the tracker.

## Set up authentication

1. Open Firebase Console, create or select a Firebase project, and enable **Authentication → Sign-in method → Email/Password**.
2. In Authentication settings, add the live tracker hostname to **Authorized domains**. Keep the Firebase-hosted email action handler and enable email enumeration protection. Set the Firebase password policy to require at least 12 characters.
3. Copy the project's **Web API Key** from the Firebase project settings. Set `FIREBASE_WEB_API_KEY` as a Production environment variable in the existing Vercel project. Use the Web API Key and keep service account keys out of the app.
4. Deploy to a staging URL and check sign-up, email verification, sign-in, sign-out, and password reset before assigning the live domain.

## Existing records

Before switching the live site, sign in with the current access password and use **Export backup**. After creating and verifying your account, sign in and use **Restore → Add to tracker** to move the records into your account. Each account uses separate browser storage. Signing in on another browser opens that browser's records. To move records between browsers, use a private backup.
