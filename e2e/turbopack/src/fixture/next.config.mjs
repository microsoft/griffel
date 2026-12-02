export default {
  experimental: { turbopackMinify: false },
  turbopack: {
    root: import.meta.dirname,
    rules: {
      '*.{js,jsx,ts,tsx}': {
        condition: { all: [{ not: 'foreign' }, { content: /make(Reset|Static)?Styles/ }] },
        loaders: ['@griffel/turbopack-loader'],
      },
    },
  },
};
