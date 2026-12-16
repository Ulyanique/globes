import { defineConfig } from 'vite';

// Relative base so the built app also loads from file:// inside Electron.
export default defineConfig({
  base: './',
  build: {
    rolldownOptions: {
      output: {
        // Keep three.js in its own cached vendor chunk separate from app code.
        codeSplitting: {
          groups: [
            {
              name: 'three',
              test: /node_modules[\\/]three[\\/]/,
            },
          ],
        },
      },
    },
  },
});
