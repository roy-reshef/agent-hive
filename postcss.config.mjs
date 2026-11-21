/**
 * PostCSS config: no plugins.
 *
 * WHY: styles/*.css is plain modern CSS (nesting, color-mix, oklch) that
 * current browsers support. Without this file Next.js applies its default
 * transforms, which rewrite some rules (for example they add
 * font-feature-settings fallbacks). An empty plugin list ships the CSS as written.
 */
const config = {
  plugins: {},
};

export default config;
