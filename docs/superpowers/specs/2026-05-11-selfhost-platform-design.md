# Koda — Plateforme de deploiement self-hosted (type Vercel/Netlify)

**Date :** 2026-05-11  
**Scope :** Backend Node.js + Dashboard HTML minimal

---

## 1. Vue d'ensemble

Koda est une plateforme de deploiement self-hosted pour un seul utilisateur. Elle observe un ou plusieurs repos GitHub via webhooks, detecte les pushs, lance automatiquement un build Docker, et sert les containers sur des ports assignes. Un dashboard HTML minimaliste (sans CSS framework) permet de gerer les projets et consulter les logs.

---

## 2. Architecture

```
GitHub
  │  (webhook push event)
  ▼
Express/Fastify Server (Node.js) — process unique
  ├── /webhook          ← recoit les events GitHub (verifie HMAC)
  ├── /api/*            ← REST API
  ├── /auth/github      ← OAuth GitHub
  ├── Build Queue       ← file d'attente en memoire (array async)
  └── Build Runner      ← clone, detecte type, docker build + run
          │
          ▼
      Docker Engine (via socket /var/run/docker.sock)
          ├── Container projet A (port auto-assigned)
          ├── Container projet B
          └── ...

PostgreSQL
  ├── users
  ├── projects
  └── deployments

Dashboard
  └── Pages HTML rendues cote serveur (EJS)
```

---

## 3. Base de donnees (PostgreSQL)

### `users`
| colonne | type | description |
|---|---|---|
| id | SERIAL PK | |
| github_id | INTEGER UNIQUE | ID GitHub |
| username | TEXT | login GitHub |
| avatar_url | TEXT | |
| access_token | TEXT | token OAuth GitHub |
| created_at | TIMESTAMP | |

### `projects`
| colonne | type | description |
|---|---|---|
| id | SERIAL PK | |
| user_id | INTEGER FK | |
| name | TEXT | nom affiche |
| repo_full_name | TEXT | ex: user/mon-repo |
| branch | TEXT | ex: main |
| build_command | TEXT | override auto-detection |
| output_dir | TEXT | dossier static a servir |
| env_vars | JSONB | variables d'env du container |
| container_port | INTEGER | port expose dans le container |
| assigned_port | INTEGER | port hote alloue |
| container_id | TEXT | ID Docker du container en cours |
| created_at | TIMESTAMP | |

### `deployments`
| colonne | type | description |
|---|---|---|
| id | SERIAL PK | |
| project_id | INTEGER FK | |
| commit_sha | TEXT | |
| commit_message | TEXT | |
| status | TEXT | queued / building / success / failed |
| logs | TEXT | sortie complete du build |
| created_at | TIMESTAMP | |

---

## 4. Detection automatique du type de projet

Le Build Runner inspecte le repo clone dans cet ordre :

1. `Dockerfile` present → `docker build` direct  
2. `package.json` present → image Node.js alpine, `npm install && npm run build` ou `npm start`  
3. `requirements.txt` present → image Python alpine, `pip install -r requirements.txt && python app.py`  
4. Rien → image `nginx:alpine`, servir le dossier statique tel quel  

Le `build_command` du projet peut overrider cette detection.

---

## 5. Flux de deploiement

1. GitHub envoie un `push` event sur `POST /webhook`
2. Le serveur verifie la signature HMAC (`X-Hub-Signature-256`)
3. Il trouve le projet correspondant (`repo_full_name` + `branch`)
4. Cree un `deployment` avec status `queued`
5. Ajoute le job a la Build Queue (array en memoire, worker async)
6. Le worker :
   - Clone le repo via `git clone` (token GitHub dans l'URL)
   - Detecte le type de projet
   - Lance `docker build -t koda-<project_id>:<commit_sha> .`
   - Stoppe et supprime l'ancien container si existant
   - Lance `docker run -d -p <assigned_port>:<container_port> --name koda-<project_id> ...`
   - Stream les logs dans le champ `logs` du deployment (append progressif)
   - Met a jour le status `success` ou `failed`

---

## 6. API REST

| methode | route | description |
|---|---|---|
| GET | /auth/github | redirect vers GitHub OAuth |
| GET | /auth/github/callback | recoit code, cree session |
| GET | /api/projects | liste des projets |
| POST | /api/projects | creer un projet |
| GET | /api/projects/:id | detail projet + dernier deployment |
| DELETE | /api/projects/:id | supprimer projet + arreter container |
| POST | /api/projects/:id/deploy | deploy manuel |
| GET | /api/deployments/:id | detail deployment + logs |
| POST | /webhook | recoit events GitHub |

Toutes les routes `/api/*` sont protegees par session (GitHub OAuth). `/webhook` est protege par HMAC uniquement.

---

## 7. Dashboard HTML (EJS, sans CSS framework)

| page | route | contenu |
|---|---|---|
| Index | `/` | liste projets, statut container (up/down), lien vers dernier deploy |
| Nouveau projet | `/projects/new` | formulaire : repo, branch, build_command, port, env vars |
| Detail projet | `/projects/:id` | infos, liste deployments, bouton deploy manuel |
| Logs deploy | `/deployments/:id` | logs en direct (polling JS toutes les 2s sur `/api/deployments/:id`) |

Le frontend utilise uniquement du HTML natif avec formulaires POST et un snippet JS minimal pour le polling des logs. Aucun framework CSS ni JS.

---

## 8. Stack technique

| composant | choix |
|---|---|
| Runtime | Node.js 20 LTS |
| Framework HTTP | Fastify |
| Template engine | EJS |
| ORM/Query | `pg` (node-postgres) direct |
| Docker SDK | `dockerode` |
| Auth | `passport-github2` + `express-session` / cookie |
| Webhook HMAC | `crypto` (stdlib Node) |
| Git clone | `simple-git` |
| Queue builds | Array en memoire + `async/await` sequentiel |

---

## 9. Ce qui est hors scope (v1)

- Multi-utilisateurs
- Custom domaines / reverse proxy automatique
- Preview deployments par PR
- Rollback
- Secrets management avance
- Interface CSS soignee
