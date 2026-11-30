import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    output: "standalone",

    outputFileTracingExcludes: {
        "/*": [
            "./storage/**/*",
        ],
        "/api/agent/gainer/persistent-sync-all": [
            "./FEATURES.md",
            "./README.md",
            "./docs/**/*",
            "./next.config.ts",
            "./package.json",
            "./package-lock.json",
            "./src/**/*",
            "./storage/**/*",
        ],
        "next-server": [
            "./storage/**/*",
        ],
    },

    reactStrictMode: false,

    productionBrowserSourceMaps: false,

    poweredByHeader: false,

    experimental: {
        // The proxy (src/proxy.ts) reads every request body it checks and
        // passes on only the first 10 MB by default. A storage push
        // (/api/system/debug/import) is larger, so the route got cut-off JSON.
        // Match the import route's own 100mb body limit.
        proxyClientMaxBodySize: "100mb",
    },

    turbopack: {
        root: __dirname,
    },
};

export default nextConfig;
