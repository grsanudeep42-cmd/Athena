/** @type {import('next').NextConfig} */
const nextConfig = {
  // WASM is loaded at runtime via fetch from /public/wasm-pkg/
  // No webpack WASM experiment needed.
};

export default nextConfig;
