import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Browsers only honour this over HTTPS, so it is harmless on a plain-HTTP test machine.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // Stamped into the code when it is built, and shown by /api/health, so you can tell from outside which
  // build a host is really running (a deployment can restart an old build without anyone noticing).
  // Computed once and stored in process.env: the build compiles the server and the browser code in separate
  // workers that each load this file, and a fresh new Date() in each gave the two halves different times,
  // so every open tab showed the "new version" bar forever. Workers inherit process.env from the main build.
  env: { BUILD_TIME: (process.env.BUILD_TIME ||= new Date().toISOString()) },
  devIndicators: false,
  poweredByHeader: false,
  // GoDaddy's preview runs the dev server behind its own address; without this Next blocks its live-reload requests.
  allowedDevOrigins: ["*.airoapp.ai"],
  // Lets a second build (e.g. a production test run) use its own folder without touching the
  // `next dev` cache in .next. Unset in normal use.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // The host builds on top of the .next folder of an earlier build (it never runs our `prebuild` that wipes it).
  // Webpack's disk cache then reused old page code, so the live site kept old screens while newer API routes
  // were updated. Production builds always compile from the source files instead; dev keeps its cache.
  webpack: (config, { dev }) => {
    if (!dev) config.cache = false;
    return config;
  },
  // The host's build container has little RAM, and its build was ended by the OOM killer ("Killed") at
  // "Collecting page data" (no .next left, so the site answered "Service Unavailable"). Three things keep it small:
  // - cpus 1: Next starts one worker per CPU it sees (15 on the host), each loading the whole app;
  // - webpackBuildWorker: our custom webpack() above turns this off by default, which left the compiler's memory
  //   held in the main process while those workers started; in a worker it is freed when compiling ends;
  // - webpackMemoryOptimizations: lower peak memory while compiling, slightly slower.
  experimental: {
    cpus: 1,
    webpackBuildWorker: true,
    webpackMemoryOptimizations: true,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
