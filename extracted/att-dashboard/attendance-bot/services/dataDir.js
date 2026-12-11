const fs = require('fs');
const os = require('os');
const path = require('path');

// Vercel and other serverless platforms mount the deployment read-only.
// Keep app-local data in a writable directory, falling back to the temp dir.
function resolveDataDir() {
  const candidates = [];
  if (process.env.DATA_DIR) candidates.push(process.env.DATA_DIR);
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    candidates.push(path.join(os.tmpdir(), 'sei-attendance-data'));
  }
  candidates.push(path.join(__dirname, '..', 'data'));
  candidates.push(path.join(os.tmpdir(), 'sei-attendance-data'));

  for (const candidate of candidates) {
    try {
      fs.mkdirSync(candidate, { recursive: true });
      fs.accessSync(candidate, fs.constants.W_OK);
      return candidate;
    } catch (error) { /* try the next writable location */ }
  }
  return os.tmpdir();
}

const DATA_DIR = resolveDataDir();

module.exports = { DATA_DIR };
