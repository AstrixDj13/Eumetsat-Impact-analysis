import { defineConfig } from 'vite';

// Relative base so the built app works under a GitHub Pages *project* subpath
// (https://<user>.github.io/<repo>/) as well as at a domain root. Runtime data
// fetches use import.meta.env.BASE_URL via the asset() helper in main.js.
export default defineConfig({
  base: './',
  server: {
    proxy: {
      '/api': 'http://localhost:3000'
    }
  }
});
