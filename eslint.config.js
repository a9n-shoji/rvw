import eslint from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      "node_modules",
      "playwright-report",
      "test-results",
      "test/e2e/fixture-server.mjs",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            "eslint.config.js",
            "scripts/*.mjs",
            "test/e2e/*.mjs",
            "src/infrastructure/navigation/parser-worker-bootstrap.mjs",
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  {
    files: ["src/server/**/*.ts", "src/application/**/*.ts", "src/cli/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSAsExpression[expression.type='TSAsExpression']",
          message:
            "Do not double-cast parsed input, including through an alias of unknown or any. The value must be assignable to the service parameter; add `| undefined` to optional fields instead of asserting. This lint is a tripwire; the compiler check is the guarantee.",
        },
        {
          selector:
            "TSAsExpression[typeAnnotation.type='TSTypeReference'][typeAnnotation.typeName.name='Parameters'], TSAsExpression[typeAnnotation.type='TSIndexedAccessType'][typeAnnotation.objectType.type='TSTypeReference'][typeAnnotation.objectType.typeName.name='Parameters']",
          message:
            "Do not assert parsed input to Parameters<...>. Make the service parameter accept the schema output, including `| undefined` on optional fields.",
        },
      ],
    },
  },
  {
    files: ["skills/rvw-watch-comments/scripts/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ["test/fixtures/**/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  },
);
