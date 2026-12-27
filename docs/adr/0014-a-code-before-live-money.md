# A code before live money

27 December 2026. Before a signed-in browser sends a live payout, connects a live provider or changes live provider keys, the seller types a 6-digit code from their email. A session lasts 30 days, so a stolen or borrowed browser could otherwise empty a provider account.

We chose a code over a link: whoever holds a stolen session can cause an email, and a seller may click its link out of habit, while a code must be carried back to the browser that asked. The code belongs to that one session, is stored hashed, lasts 10 minutes and takes 5 tries. A business gets at most 5 codes in 15 minutes and 20 a day. Signing in by email, or typing the code, counts for 15 minutes.

API keys are not asked, because a server cannot read email and a seller cannot mint a live key alone. Test mode is not asked, because nothing moves. An authenticator app is not built: every seller already has the email they sign in with. It does not protect a seller whose email account is stolen.
