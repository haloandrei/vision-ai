# Repository Agent Instructions

## Project

Read the project documentation before you plan or change the repository.
Keep code and documentation consistent with accepted project decisions.

Vision AI is a React and Express application.
The production server listens on port `3344`.
The public application name is `vision-ai.haloandrei.com`.

Keep shared data types in `src/types.ts`.
Keep API routes under `/api/v1`.
Keep demonstration records in `server/seed.ts`.
Validate shared sessions through haloandrei.com OAuth.
Store organization roles and permissions in the Vision AI data store.
Enforce role permissions in the API.

Run the type check, API tests, and production build after code changes.
Run the browser test after interface or workflow changes.

## Writing

Use `ste-writing-skill.md` for project prose.
Run `python ste-lint.py <file>` when you create or revise prose.

## Commits

Use a conventional commit type followed by a colon and a short message.
Do not add a scope in parentheses.

Allowed format:

`type: short message`

Examples:

- `feat: add user authentication`
- `fix: handle an empty configuration file`
- `chore: update development dependencies`

Do not use scoped formats such as `feat(api): ...` or `fix(parser): ...`.
