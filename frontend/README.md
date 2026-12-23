# Frontend

The Product Photo Studio interface: React 19, TypeScript, Vite and Tailwind CSS. See the [main README](../README.md) for
setup and for what the app does.

```bash
npm ci
npm run dev        # http://localhost:5173; expects the backend on port 8000
npm run lint
npm run typecheck
npm test
npm run build      # into dist/, which the backend serves
```

| Folder | What's in it |
|---|---|
| `src/studio` | Home and the photo editor |
| `src/editor` | Drawing: looks, geometry and the renderer |
| `src/collage` | Collages |
| `src/items` | Items and shot lists |
| `src/listing` | Listing drafts |
| `src/print` | Printing, behind the `printCatalog` flag |
| `checks` | Browser checks |

`render-check.html` draws the shared render cases in a real browser. CI runs it in headless Chrome.
