# Contributing to Valvelane

Thank you for your interest in contributing to **Valvelane**!

## Branching Workflow
- Never commit or push directly to `main`.
- Always branch from the latest `main`: `git checkout main && git pull`
- Use one branch per feature or independent task: `type/short-description` (e.g., `feat/webhook-ingestion`, `fix/retry-backoff`, `chore/ci-updates`).

## Conventional Commits
Use `type(scope): description` for all commits and Pull Request titles:
- **Types:** `feat`, `fix`, `chore`, `refactor`, `test`, `ci`, `docs`, `perf`, `build`
- **Scopes:** `repo`, `ci`, `docs`, `shared`, `dashboard`, `api`, `db`, `auth`, `ingest`, `delivery`, `endpoints`, `destinations`, `routes`, `events`, `deliveries`

## Pull Requests
- All PRs target `main` and are merged via **Squash and merge**.
- Ensure `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm test` pass before opening a PR.
- Never commit `.env` files or secrets.
