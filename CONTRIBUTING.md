# Contributing

Bug reports, ideas and pull requests are welcome. For a security problem, see [SECURITY.md](SECURITY.md) instead of
opening an issue.

## Trying a change

The web page runs on made-up data without Docker, a database or printers:

```bash
cd frontend && npm ci && npm run mock      # http://localhost:3637
```

The README's [For developers](README.md#for-developers) section has the rest: running the server, how the project is
laid out, and the tests.

## Before a pull request

```bash
cd backend && pip install -r requirements.txt && python -m pytest -q
cd frontend && npm test && npm run build && npm run check:mock && npm run check:themes
```

GitHub runs the same checks, and the plugins' own tests, on every pull request.

- A new or changed API route is mirrored in the mockup (`frontend/mock/`), and listed by `python -m app.api_routes`.
- Text on the page is plain language, for someone running a print farm.
- Keep the README current when something works differently.
- Name a commit by its area and what it does for the user: `Monitor: every printer's camera in one grid`.
- A new Python package goes in `backend/requirements.in`; the command at its top then rewrites `requirements.txt`.

A plugin of your own doesn't need a change here: see [docs/plugins.md](docs/plugins.md).

Farmhand is under the [AGPL-3.0](LICENSE), and so is what you contribute.
