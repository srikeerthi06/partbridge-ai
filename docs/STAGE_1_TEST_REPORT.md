# Stage 1 test report

| Check | Result |
|---|---|
| `npm run build` (tsc + vite) | PASSED |
| `npm --prefix functions run lint` | PASSED |
| `npm --prefix functions test` (81 tests: 16 logic, 29 integration on fake Firestore, 36 existing unit) | PASSED 81/81 |
| Mutation checks (5 deliberate bugs) | 3 caught; 2 shadowed by redundant controls |
| Secret scan of ZIP contents | see delivery message |
| `security/idempotency.test.js`, `rateLimit.test.js`, `emulator.test.js` | COULD NOT RUN (need Firestore emulator). 10 of these failed at baseline here for that reason only |
| `marketplace/functions.test.js` on REAL emulator | NOT RUN |
| `firestore.rules.test.cjs`, `firestore.rules.stage1.test.cjs` | NOT RUN |
| Deploy to Firebase | NOT DONE |
