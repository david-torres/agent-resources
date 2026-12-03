require('dotenv').config();

const DEPRECATED_ALIASES = [
  ['SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEY'],
  ['SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY']
];

// Mock mode needs no real Supabase project. Point the browser's Supabase JS
// client at the local data service too, so it has non-empty values to read.
if (process.env.MOCK_DATA === '1') {
  process.env.SUPABASE_URL ||= process.env.MOCK_DATA_URL || 'http://127.0.0.1:4010';
  process.env.SUPABASE_PUBLISHABLE_KEY ||= 'mock-public-key';
  process.env.SUPABASE_SECRET_KEY ||= 'mock-secret-key';
  process.env.OPENAI_API_KEY ||= 'mock-openai-key';
}

for (const [deprecated, current] of DEPRECATED_ALIASES) {
  if (process.env[current] === undefined || process.env[current] === '') {
    if (process.env[deprecated]) {
      console.warn(
        `[env] ${deprecated} is deprecated; use ${current}. Falling back to ${deprecated} for this run.`
      );
      process.env[current] = process.env[deprecated];
    }
  }
}
