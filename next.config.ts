import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // CLAUDE.md holds the agent rules, including the Next.js one; next dev must not write an AGENTS.md.
  agentRules: false,
  outputFileTracingExcludes: {
    "*": [
      "tests/**",
      "**/*.test.ts",
      "**/*.test.tsx",
    ],
  },
};

export default nextConfig;
