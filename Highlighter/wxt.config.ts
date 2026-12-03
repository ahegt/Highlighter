import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  vite: () => ({
    resolve: {
      alias: {
        // Map any React-shaped imports to Preact equivalents, so the
        // side panel bundles Preact even if something emits react imports
        react: 'preact/compat',
        'react/jsx-runtime': 'preact/jsx-runtime',
      },
    },
  }),

  manifest: {
    name: 'Highlighter',
    description:
      'Local-first web highlighter with notes, tags, folders and exports.',

    permissions: [
      'activeTab',
      'scripting',
      'storage',
      'unlimitedStorage',
      'sidePanel',
      'contextMenus',
      'downloads',
    ],
    host_permissions: ['<all_urls>'],

    action: {
      default_title: 'Highlighter',
    },
  },
});