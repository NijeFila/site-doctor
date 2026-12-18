# @site-doctor/server

Self-hosted Site Doctor: the HTTP API, the web interface (included in `public/`), stored report
links and scheduled monitoring with incidents and webhooks. State is a single SQLite file.

```sh
npm install --global @site-doctor/server
SITE_DOCTOR_ADMIN_TOKEN="$(openssl rand -hex 32)" site-doctor-server
```

The server listens on `127.0.0.1:8080` by default. Configuration is by environment variables;
see [deployment](https://github.com/NijeFila/site-doctor/blob/main/docs/deployment.md),
[API](https://github.com/NijeFila/site-doctor/blob/main/docs/api.md) and
[monitoring](https://github.com/NijeFila/site-doctor/blob/main/docs/monitoring.md).

`buildApp()` embeds the server in another Node process and accepts a `HostingIntegration` for
expected DNS values and monitoring events; see
[integration](https://github.com/NijeFila/site-doctor/blob/main/docs/integration.md).

License: Apache-2.0.
