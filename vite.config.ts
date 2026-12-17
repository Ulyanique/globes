import { defineConfig } from 'vite';

// Relative base so the built app also loads from file:// inside Electron.
export default defineConfig({
  base: './',
  build: {
    rolldownOptions: {
      output: {
        // Keep vendor, WGSL shaders, and creature modules in separate cached chunks.
        codeSplitting: {
          groups: [
            {
              name: 'three',
              test: /node_modules[\\/]three[\\/]/,
            },
            {
              name: 'shaders-sim',
              test: /[\\/]src[\\/]sim[\\/]shaders[\\/]/,
            },
            {
              name: 'shaders-render',
              test: /[\\/]src[\\/]render[\\/]wgsl[\\/]/,
            },
            {
              name: 'creatures',
              test: /[\\/]src[\\/](?:fish|kelp|reef|rt)[\\/]/,
            },
          ],
        },
      },
    },
  },
});
