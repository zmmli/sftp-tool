/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ios: {
          blue: 'rgb(var(--ios-blue) / <alpha-value>)',
          green: 'rgb(var(--ios-green) / <alpha-value>)',
          orange: 'rgb(var(--ios-orange) / <alpha-value>)',
          red: 'rgb(var(--ios-red) / <alpha-value>)',
          bg: 'rgb(var(--ios-bg) / <alpha-value>)',
          card: 'rgb(var(--ios-card) / <alpha-value>)',
          label: 'rgb(var(--ios-label) / <alpha-value>)',
          secondary: 'rgb(var(--ios-secondary) / <alpha-value>)',
          tertiary: 'rgb(var(--ios-tertiary) / <alpha-value>)',
          elevated: 'var(--ios-elevated)',
          sidebar: 'var(--ios-sidebar)',
          fill: 'var(--ios-fill)',
          'fill-strong': 'var(--ios-fill-strong)',
          border: 'var(--ios-border)'
        }
      },
      opacity: {
        8: '0.08',
        12: '0.12',
        14: '0.14',
        18: '0.18',
        22: '0.22',
        24: '0.24',
        92: '0.92'
      },
      boxShadow: {
        'ios-card': '0 1px 2px rgba(0, 0, 0, 0.04), 0 4px 16px rgba(0, 0, 0, 0.04)',
        'ios-float': '0 12px 36px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.06)',
        'ios-pill': '0 1px 3px rgba(0, 0, 0, 0.08)'
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"SF Pro Display"',
          '"PingFang SC"',
          '"Microsoft YaHei UI"',
          '"Segoe UI"',
          'sans-serif'
        ],
        mono: ['"SF Mono"', '"Cascadia Code"', '"JetBrains Mono"', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
}
