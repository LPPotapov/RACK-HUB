/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Colors are CSS variables (src/index.css) so a scoped theme can
        // re-skin the shared components: Canaletto values are the :root
        // default; .theme-vm (Tournament Builder, PHASE 4C) overrides them.
        canaletto: {
          bg: 'rgb(var(--cl-bg) / <alpha-value>)',
          panel: 'rgb(var(--cl-panel) / <alpha-value>)',
          panel2: 'rgb(var(--cl-panel2) / <alpha-value>)',
          border: 'rgb(var(--cl-border) / <alpha-value>)',
          bordergold: 'rgb(var(--cl-bordergold) / <alpha-value>)',
          cream: 'rgb(var(--cl-cream) / <alpha-value>)',
          gold: 'rgb(var(--cl-gold) / <alpha-value>)',
          goldsoft: 'rgb(var(--cl-goldsoft) / <alpha-value>)',
          magenta: 'rgb(var(--cl-magenta) / <alpha-value>)',
          lavender: 'rgb(var(--cl-lavender) / <alpha-value>)',
          violet: 'rgb(var(--cl-violet) / <alpha-value>)',
        },

      },
      fontFamily: {
        condensed: ['Arial Narrow', 'Oswald', 'Arial', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
