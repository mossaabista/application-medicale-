# TensioCare — espace médecin + app patient (web)

Équipe FB12 · GNG1503 · uOttawa. Serveur Express (`server.js`) relié à la base MongoDB de l'application mobile.

- Espace médecin : `/`
- App patient (version web) : `/patient/`

Variables d'environnement (sur Vercel, jamais dans le dépôt) : `MONGODB_URI`, `SESSION_SECRET`, `JWT_SECRET`.
Sans `MONGODB_URI`, le site démarre en mode démo avec des patients fictifs.
