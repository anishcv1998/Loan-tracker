# Loan Tracker sign-in

This version adds password sign-in for one owner. The sign-in form and session checks run on Vercel. Loan records continue to use the browser’s local storage on the existing website address.

Before deploying, add a Production environment variable named `TRACKER_ACCESS_KEY` in the Vercel project. Use a randomly generated password of at least 32 characters and keep it in your password manager. The website uses that value as the access password. Deploy these files to the existing Vercel project and visit its same address to retain the browser’s saved records.
