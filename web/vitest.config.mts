import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
    // Same "@/..." alias as tsconfig.json, for tests of the API routes.
    resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
    test: {
        environment: "node",
        include: ["lib/**/*.test.ts", "components/**/*.test.{ts,tsx}"],
    },
});
