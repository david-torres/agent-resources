const { beforeEach, describe, expect, test } = require('bun:test');
const { createMockClients, resetMockStore } = require('../mock/supabase-client');

let supabase;
let supabaseAdmin;

beforeEach(() => {
  resetMockStore();
  ({ supabase, supabaseAdmin } = createMockClients());
});

describe('mock Supabase client', () => {
  test('filters, orders and limits rows', async () => {
    const { data, error } = await supabase
      .from('classes')
      .select('id, name')
      .eq('content_format', 'aspirant')
      .order('name', { ascending: true })
      .limit(3);
    expect(error).toBeNull();
    expect(data).toHaveLength(3);
    expect(data.every((row) => row.content_format === 'aspirant')).toBe(true);
    expect(data.map((row) => row.name)).toEqual([...data.map((row) => row.name)].sort());
  });

  test('resolves PostgREST embeds and qualified filters', async () => {
    const nav = await supabase
      .from('nav_items')
      .select('*, pages:page_id (id, slug, title)')
      .eq('is_active', true);
    expect(nav.data.find((row) => row.label === 'Mock Page').pages.slug).toBe('mock-home');

    const grants = await supabaseAdmin
      .from('rules_pdf_unlocks')
      .select('expires_at, rules_pdf:rules_pdfs!inner(rules_edition, title)')
      .eq('user_id', 'user-2')
      .eq('rules_pdf.book_type', 'core')
      .or('expires_at.is.null,expires_at.gt.2020-01-01T00:00:00.000Z');
    expect(grants.error).toBeNull();
    expect(grants.data).toHaveLength(2);
    expect(grants.data.map((row) => row.rules_pdf.rules_edition).sort()).toEqual(['advent', 'aspirant']);
  });

  test('supports single, maybeSingle and PGRST116', async () => {
    const found = await supabase.from('profiles').select('*').eq('user_id', 'user-2').single();
    expect(found.data.name).toBe('Mock Player');
    const missing = await supabase.from('profiles').select('*').eq('user_id', 'nope').single();
    expect(missing.data).toBeNull();
    expect(missing.error.code).toBe('PGRST116');
    const maybe = await supabase.from('profiles').select('*').eq('user_id', 'nope').maybeSingle();
    expect(maybe.data).toBeNull();
    expect(maybe.error).toBeNull();
  });

  test('returns a fake user for mock tokens only', async () => {
    const admin = await supabase.auth.getUser('mock-admin-token');
    expect(admin.data.user.id).toBe('user-1');
    expect(admin.data.user.app_metadata.role).toBe('admin');
    const player = await supabase.auth.getUser('mock-player-token');
    expect(player.data.user.id).toBe('user-2');
    const denied = await supabase.auth.getUser('bearer-from-realsupabase');
    expect(denied.error).toBeTruthy();
  });

  test('inserts, updates, upserts and deletes in memory', async () => {
    const created = await supabaseAdmin.from('badges').insert({ name: 'Temp', description: 'x' }).select().single();
    expect(created.data.id).toBe('badge-3');
    const updated = await supabaseAdmin.from('badges').update({ name: 'Renamed' }).eq('id', created.data.id).select().single();
    expect(updated.data.name).toBe('Renamed');
    const upserted = await supabaseAdmin.from('badges').upsert({ id: created.data.id, name: 'Upserted' }, { onConflict: 'id' }).select().single();
    expect(upserted.data.name).toBe('Upserted');
    expect((await supabaseAdmin.from('badges').select('*')).data).toHaveLength(3);
    await supabaseAdmin.from('badges').delete().eq('id', created.data.id);
    expect((await supabaseAdmin.from('badges').select('*')).data).toHaveLength(2);
  });

  test('handles count/head and RPCs', async () => {
    const counted = await supabase.from('classes').select('*', { count: 'exact' });
    expect(counted.count).toBeGreaterThan(0);
    const head = await supabase.from('classes').select('*', { count: 'exact', head: true });
    expect(head.data).toBeNull();
    expect(head.count).toBe(counted.count);
    const saved = await supabaseAdmin.rpc('save_character_atomic', {
      p_character_id: 'character-1',
      p_character: { name: 'Renamed Debugger' }
    });
    expect(saved.error).toBeNull();
    expect((await supabase.from('characters').select('name').eq('id', 'character-1')).data[0].name).toBe('Renamed Debugger');
  });
});
