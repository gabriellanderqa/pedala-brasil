import { defineConfig } from 'vite';

// BASE_PATH permite publicar numa subpasta (ex.: GitHub Pages em /pedala-brasil/).
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
});
