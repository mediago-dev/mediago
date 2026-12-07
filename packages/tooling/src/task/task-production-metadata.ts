import { loadProfileEnv } from "../env/index.ts";

const ALLOWED_METADATA_NAMES = new Set(["APP_NAME", "APP_ID", "APP_COPYRIGHT"]);

const metadataNames = process.argv.slice(2);
if (
  metadataNames.length === 0 ||
  metadataNames.some((name) => !ALLOWED_METADATA_NAMES.has(name))
) {
  process.stderr.write("Unsupported production metadata variable name.\n");
  process.exit(2);
}

process.env.MEDIAGO_PROFILE ??= "production";
try {
  loadProfileEnv(process.cwd());
} catch {
  process.stderr.write(
    "Production metadata validation could not load the selected profile. Set MEDIAGO_PROFILE to development, test, or production and check the matching dotenv files.\n",
  );
  process.exit(2);
}

const allPresent = metadataNames.every(
  (name) => (process.env[name]?.trim().length ?? 0) > 0,
);

process.stdout.write(allPresent ? "present" : "missing");
