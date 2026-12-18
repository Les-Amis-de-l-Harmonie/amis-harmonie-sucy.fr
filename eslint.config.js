import js from "@eslint/js";
import typescript from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import prettier from "eslint-config-prettier";

export default [
  js.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js,jsx}"],
    plugins: {
      "@typescript-eslint": typescript,
      react,
      "react-hooks": reactHooks,
    },
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        // Browser globals
        window: "readonly",
        document: "readonly",
        navigator: "readonly",
        console: "readonly",
        alert: "readonly",
        confirm: "readonly",
        fetch: "readonly",
        FormData: "readonly",
        Blob: "readonly",
        Image: "readonly",
        FileReader: "readonly",
        localStorage: "readonly",
        crypto: "readonly",
        CryptoKey: "readonly",
        AbortSignal: "readonly",
        RequestInit: "readonly",
        // Cloudflare Workers (types globaux de worker-configuration.d.ts)
        D1Database: "readonly",
        D1PreparedStatement: "readonly",
        // HTML Element types
        HTMLElement: "readonly",
        HTMLInputElement: "readonly",
        HTMLImageElement: "readonly",
        HTMLButtonElement: "readonly",
        HTMLDivElement: "readonly",
        HTMLParagraphElement: "readonly",
        HTMLHeadingElement: "readonly",
        HTMLTableElement: "readonly",
        HTMLTableSectionElement: "readonly",
        HTMLTableRowElement: "readonly",
        HTMLTableCellElement: "readonly",
        HTMLTableCaptionElement: "readonly",
        HTMLFormElement: "readonly",
        HTMLTextAreaElement: "readonly",
        // Web APIs
        DOMParser: "readonly",
        URLSearchParams: "readonly",
        URL: "readonly",
        File: "readonly",
        Request: "readonly",
        Response: "readonly",
        Headers: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        createImageBitmap: "readonly",
        IntersectionObserver: "readonly",
        KeyboardEvent: "readonly",
        React: "readonly",
        // Cloudflare Workers types
        Env: "readonly",
        ExecutionContext: "readonly",
        // TypeScript built-ins
        string: "readonly",
        // Node globals
        process: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
        module: "readonly",
        require: "readonly",
      },
    },
    settings: {
      react: {
        version: "19.2.3",
      },
    },
    rules: {
      // TypeScript
      "no-unused-vars": "off", // Superseded by @typescript-eslint/no-unused-vars
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-explicit-any": "warn",

      // React
      "react/prop-types": "off", // Using TypeScript for prop validation
      "react/react-in-jsx-scope": "off", // Not needed with new JSX transform

      // General
      "no-console": ["warn", { allow: ["warn", "error"] }],
    },
  },
  {
    ignores: [
      "node_modules/",
      ".tmp/",
      "dist/",
      "build/",
      "*.config.js",
      "*.config.ts",
      "public/",
      ".husky/",
      "src/lib/**/emails/*-html.ts",
    ],
  },
  prettier,
];
