# Vision AI

Vision AI manages media production pipelines and queued content requests.

## Features

- Manage queued content requests with 3-stage breadcrumb progress tracking.
- Track media project phases with radial depletion progress meters.
- Control organizations and user roles for administrators, associates, and viewers.
- Protect private projects with custom viewer access lists.
- Authenticate sessions with the shared haloandrei.com identity service.

## Architecture

Vision AI uses React 19 on Vite for the client interface.
The backend runs Express on Node.js.
The server stores project state in a local JSON file.

## Development Setup

Install the dependencies:

```shell
npm install
```

Start the development servers:

```shell
npm run dev
```

The web client runs on `http://localhost:5173`.
The API server listens on `http://localhost:3344`.

## Tests

Run the unit and API test suite:

```shell
npm test
```

Run the end-to-end browser tests:

```shell
npm run test:e2e
```

Run the prose linter on documentation files:

```shell
npm run lint:prose
```

## Production Build

Build the static client bundle:

```shell
npm run build
```

Run the production service:

```shell
npm start
```
