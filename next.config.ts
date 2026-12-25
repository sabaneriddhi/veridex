import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Read from disk when the map opens, so the build has to be told to ship them.
  outputFileTracingIncludes: { "/map": ["./data/geo/*.csv"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
