// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

const rawBase = process.env.SITE_BASE;
const base =
  rawBase === undefined
    ? '/OceanHub'
    : (() => {
        const trimmed = rawBase.trim().replace(/\/+$/, '');
        if (!trimmed) return '/';
        return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
      })();

export default defineConfig({
  site: process.env.SITE_URL?.trim() || 'https://liuh886.github.io',
  base,
  trailingSlash: 'always',
  vite: {
    plugins: [tailwindcss()]
  }
});
