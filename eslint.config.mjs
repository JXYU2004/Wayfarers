import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const moduleRoot = path.join(root, "src/modules/travel-profile");
const publicEntries = new Set(["contract", "server", "ui", "ui/index"]);
const optionsConsumers = new Set([
  path.join(root, "tests/fixtures.ts"),
  path.join(root, "tests/unit/travel-profile/validation.test.ts"),
]);

const inside = (directory, filename) =>
  filename === directory || filename.startsWith(directory + path.sep);

// Resolve imports before checking them so aliases and relative paths obey the same rule.
const publicTravelProfileImports = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      privateImport:
        "Travel-profile implementation is private. Use @/modules/travel-profile/contract, @/modules/travel-profile/server or @/modules/travel-profile/ui.",
    },
  },
  create(context) {
    const filename = path.resolve(context.filename);
    if (inside(moduleRoot, filename)) return {};

    function check(source) {
      if (!source) return;
      const specifier =
        source.type === "TemplateLiteral" && source.expressions.length === 0
          ? source.quasis[0].value.cooked
          : source.value;
      if (typeof specifier !== "string") return;

      let target;
      if (specifier.startsWith("@/")) target = path.resolve(root, `src/${specifier.slice(2)}`);
      else if (specifier.startsWith(".") || path.isAbsolute(specifier))
        target = path.resolve(path.dirname(filename), specifier);
      else return;

      if (!inside(moduleRoot, target)) return;
      const entry = path
        .relative(moduleRoot, target)
        .split(path.sep)
        .join("/")
        .replace(/\.[cm]?[jt]sx?$/, "");
      if (publicEntries.has(entry)) return;
      if (entry === "travel-options" && optionsConsumers.has(filename)) return;

      context.report({ node: source, messageId: "privateImport" });
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
      TSExternalModuleReference: (node) => check(node.expression),
      "CallExpression[callee.name='require']": (node) => check(node.arguments[0]),
    };
  },
};

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    plugins: {
      architecture: { rules: { "public-travel-profile-imports": publicTravelProfileImports } },
    },
    rules: { "architecture/public-travel-profile-imports": "error" },
  },
  globalIgnores([".next/**", ".vercel/**", "out/**", "next-env.d.ts", "playwright-report/**", "test-results/**"]),
]);
