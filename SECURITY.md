# Security Policy

## Supported versions

Only the latest code on the `main` branch is currently supported. Please test reports against `main`; released or archived versions are not otherwise maintained.

## Reporting a vulnerability

Please report suspected vulnerabilities through [GitHub Private Vulnerability Reporting](https://github.com/mpaydar/product-photo-studio/security/advisories/new).

Do not open a public issue or discuss an unpatched vulnerability in a public forum. Include, when available:

- a description of the issue and affected component
- affected configuration or deployment mode
- steps to reproduce or a proof of concept
- potential impact and relevant logs or screenshots

We aim to acknowledge valid reports within 48 hours and will work with you on assessment and coordinated disclosure. Remediation timing depends on severity and complexity; we will communicate status through the private advisory.

## Scope

Security reports are welcome for:

- the FastAPI backend and `/api` routes, including image, batch, collage, listing, text, and model-processing services
- the React and TypeScript frontend, including camera and native-camera integration
- local photo/library storage and metadata handling, including SQLite-backed state and exported files
- deployment and startup code in `start.py` and `tools/deploy`
- the draft iOS camera plugin under `native/studio-camera`
- AI model integration and model-file verification

Please report vulnerabilities in third-party dependencies upstream as appropriate. If the project integration or configuration makes the vulnerability reachable here, include that context in the report.
