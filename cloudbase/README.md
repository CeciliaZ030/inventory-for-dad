# CloudBase deployment notes

This project now has two backend paths:

- `server.js`: local development backend, backed by `data/db.json`.
- `cloudbase/functions/product-api`: CloudBase HTTP cloud function backend, backed by CloudBase database collections.

Create these CloudBase database collections:

```text
products
ledger_entries
```

Use the same document fields as `data/seed.json`.

Configure these environment variables before production use:

```text
ADMIN_PASSWORD=<a strong password for your dad>
AUTH_SECRET=<a long random string used to sign login cookies>
```

Do not keep the local default password in production.

Deploy target:

```text
cloudbase/functions/product-api
```

CloudBase HTTP cloud functions should listen on port `9000`; `product-api/index.js` uses `process.env.PORT || 9000`.

After deployment, configure HTTP access so `/api/*` routes to this cloud function. Then deploy the static frontend through CloudBase static hosting.
