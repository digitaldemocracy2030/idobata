import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// Get the directory name of the current module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from .env file
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

// Server configuration
export const PORT = process.env.PORT || 3001;
export const NODE_ENV = process.env.NODE_ENV || "development";

// OpenRouter API configuration
export const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
// OpenRouter でモデルが提供終了したときに、コードを変えずに差し替えられるようにする
export const POLICY_LLM_MODEL =
  process.env.POLICY_LLM_MODEL || "google/gemini-3.8-flash";

// GitHub repository settings
export const GITHUB_REPO_OWNER = process.env.GITHUB_REPO_OWNER;
export const GITHUB_REPO_NAME = process.env.GITHUB_REPO_NAME;

// GitHub App / contribution settings (used to commit changes and manage PRs)
export const GITHUB_APP_ID = process.env.GITHUB_APP_ID;
export const GITHUB_INSTALLATION_ID = process.env.GITHUB_INSTALLATION_ID;
export const GITHUB_TARGET_OWNER = process.env.GITHUB_TARGET_OWNER;
export const GITHUB_TARGET_REPO = process.env.GITHUB_TARGET_REPO;
export const GITHUB_BASE_BRANCH = process.env.GITHUB_BASE_BRANCH || "main";
// Restrict read/write operations to this subdirectory of the target repo.
// Empty (default) means the whole repository is targeted.
export const GITHUB_TARGET_PATH = (process.env.GITHUB_TARGET_PATH || "")
  .trim()
  .replace(/^\/+|\/+$/g, "");
export const GITHUB_API_BASE_URL = process.env.GITHUB_API_BASE_URL;
export const GITHUB_PRIVATE_KEY_PATH =
  process.env.GITHUB_PRIVATE_KEY_PATH || "/app/secrets/github-key.pem";

// CORS settings
export const CORS_ORIGIN =
  process.env.POLICY_CORS_ORIGIN || "http://localhost:5174";

// Database configuration
export const DATABASE_URL = process.env.DATABASE_URL;

// Validate required environment variables
if (!OPENROUTER_API_KEY) {
  console.warn(
    "OPENROUTER_API_KEY is not set. The chatbot will not function properly."
  );
}
if (!DATABASE_URL) {
  console.warn(
    "DATABASE_URL is not set. Database operations will not function."
  );
}
