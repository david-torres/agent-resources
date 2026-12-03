const { createClient } = require('@supabase/supabase-js');

// Opt-in local mode: the app talks to an in-memory Supabase-compatible shim
// backed by the same fixtures as `bun run mock:data`. No URL or keys required.
if (process.env.MOCK_DATA === '1') {
  const { createMockClients } = require('../mock/supabase-client');
  module.exports = createMockClients();
} else {
  const clientOptions = {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  };

  const anonKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!process.env.SUPABASE_URL) {
    throw new Error('SUPABASE_URL is required');
  }
  if (!anonKey) {
    throw new Error('SUPABASE_PUBLISHABLE_KEY is required');
  }
  if (!process.env.SUPABASE_SECRET_KEY) {
    throw new Error('SUPABASE_SECRET_KEY is required');
  }

  const supabase = createClient(process.env.SUPABASE_URL, anonKey, clientOptions);
  const supabaseAdmin = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SECRET_KEY,
    clientOptions
  );

  const createUserClient = (accessToken) => {
    if (!accessToken) return supabase;
    return createClient(process.env.SUPABASE_URL, anonKey, {
      ...clientOptions,
      global: { headers: { Authorization: `Bearer ${accessToken}` } }
    });
  };

  module.exports = { supabase, supabaseAdmin, anonKey, createUserClient };
}
