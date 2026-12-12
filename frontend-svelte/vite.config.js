import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

export default defineConfig({
  plugins: [svelte(), {
    name: 'precompress-static-assets',
    apply: 'build',
    async writeBundle({ dir }) {
      for (const file of await readdir(dir, { recursive: true })) {
        if (!/\.(css|js)$/.test(file)) continue;
        const path = `${dir}/${file}`;
        await writeFile(`${path}.gz`, gzipSync(await readFile(path), { level: 9 }));
      }
    }
  }],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8788',
        configure(proxy) {
          // Overwrite client input with Vite's actual incoming socket peer.
          proxy.on('proxyReq', (proxyReq, req) => {
            proxyReq.setHeader('X-KISS-Dev-Proxy-Peer', req.socket.remoteAddress || '');
          });
        }
      },
      '/icons': 'http://127.0.0.1:8788',
      '/health': 'http://127.0.0.1:8788',
      '/startpage-default-config.json': 'http://127.0.0.1:8788'
    }
  }
});
