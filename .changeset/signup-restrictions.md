---
"marp-collab": minor
---

Restrict who can create an account on a self-hosted server: `AUTH_DISABLE_SIGNUP=true` blocks all new accounts, and `AUTH_ALLOWED_EMAILS` and `AUTH_ALLOWED_EMAIL_DOMAINS` limit sign-ups to listed addresses or domains. Existing users can still sign in, and the login page explains when a sign-up was rejected.
