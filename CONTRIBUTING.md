# Contributing to HarForge

Contributions are welcome. Whether you want to add new output code generators, improve cURL flag parsing, or sharpen JSON Schema inference:

1. Fork `NetherMite-Dev/HarForge` and create a branch (`git checkout -b feat/go-client-generator`).
2. Keep `index.html` and `cli/harforge.mjs` 100% offline with zero external CDN or npm dependencies.
3. Validate JavaScript syntax (`node --check cli/harforge.mjs` and extracted inline `<script>` from `index.html`) before opening a pull request.
4. Use conventional commit messages (`feat:`, `fix:`, `docs:`, `refactor:`).
