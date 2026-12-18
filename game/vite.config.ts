import fs from 'node:fs';
import path from 'node:path';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function copyGameAssets() {
  return {
    name: 'copy-game-assets',
    closeBundle() {
      const rootDir = __dirname;
      const distDir = path.resolve(rootDir, 'dist');

      const assetsSrc = path.resolve(rootDir, 'assets');
      const assetsDest = path.resolve(distDir, 'assets');
      if (fs.existsSync(assetsSrc)) {
        fs.cpSync(assetsSrc, assetsDest, {recursive: true});
      }

      const level4Sheet = 'ASSESTS_level04.jpeg';
      const level4Src = path.resolve(rootDir, level4Sheet);
      if (fs.existsSync(level4Src)) {
        fs.copyFileSync(level4Src, path.resolve(distDir, level4Sheet));
      }
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [react(), tailwindcss(), copyGameAssets()],
});
