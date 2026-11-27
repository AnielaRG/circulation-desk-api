# Circulation Desk API

Backend for **Circulation Desk**, a small library circulation system: books, members and loans.

Built with **NestJS 12** and **PostgreSQL 16**.

## Running locally

### Prerequisites

- Node.js 22
- Docker Desktop (running)

### First-time setup

- copy .env.example to .env

  ```bash
  cp .env.example .env
  ```

- start database

  ```bash
  docker compose up -d
  docker compose ps # status "running"
  ```

Now PostgreSQL 16 is listening on port 5432 with 2 databases:

- circulation_desk for development
- circulation_desk_test for tests

### Useful commands

```bash
# container state, status
docker compose ps

# database current logs
docker compose logs -f db

# stop the database
docker compose stop

# start a stopped container
docker compose start

# remove the containers (database data stays)
docker compose down

# remove the containers AND the database data (volume)
docker compose down -v

# open a psql console
docker compose exec db psql -U postgres -d circulation_desk
```

### Compile and run the project

```bash
# install dependencies
npm install

# watch mode
npm run start:dev
```

### Troubleshooting

- docker/init-test-db.sql runs only when the volume is empty. After editing it, recreate the volume **(this deletes all database data)**:

  ```bash
  docker compose down -v
  ```

- If port 5432 is already in use (e.g. by local Postgres), stop local Postgres or change port mapping in docker-compose.yml (left side of '5432:5432', port inside the container stays) and port value in DATABASE_URL .env / .env.example.

- After running `npm install`, npm v10 may fail with `Cannot read properties of null (reading 'edgesOut')`. Use `npm install --legacy-peer-deps` instead.

### Editor setup (VS Code)

The repo includes shared workspace settings in `.vscode/settings.json`:

- `editor.formatOnSave` – files are formatted on every save
- `editor.defaultFormatter` – formatting uses Prettier with the rules from `.prettierrc`

Install the [Prettier extension](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode) (`esbenp.prettier-vscode`) so this works. Without VS Code, run Prettier from the command line:

```bash
npm run format
```

### Linting

The project uses [oxlint](https://oxc.rs/docs/guide/usage/linter) with type-aware rules (configured in `.oxlintrc.json`). To check the code in `src/` and `test/`:

```bash
npm run lint
```

The command only reports problems and does not change any files. Rules changed from the defaults:

- `typescript/no-floating-promises` – **error**: every promise must be awaited, returned or handled (e.g. with `.catch()`)
- `typescript/no-explicit-any` – **error**: `any` is not allowed; use a real type, or `unknown` when the type is not known
