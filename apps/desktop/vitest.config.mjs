// Only the desktop shell's own tests. A build stages the API (with its tests) under runtime/ and
// writes release/; those are build output, not this package's tests.
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "runtime/**", "release/**", "dist/**"],
  },
});
