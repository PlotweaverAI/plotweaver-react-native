import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  // Hermes and older Metro setups parse ES2019 without help
  target: "es2019",
  external: ["react", "react-native"],
});
