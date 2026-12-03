// Opt-in fake @supabase/supabase-js client. It speaks enough of the query
// builder / auth / storage surface used by the app to run locally with
// MOCK_DATA=1, backed by the same fixtures as mock/server.js. Writes mutate
// a process-local store only; nothing is persisted.

const { makeFixtures } = require('./fixtures');

let store = makeFixtures();
const getStore = () => store;
const resetMockStore = () => { store = makeFixtures(); };
const clone = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));
const singular = (value) => (value.endsWith('s') && !value.endsWith('ss') ? value.slice(0, -1) : value);
const pluralize = (value) => (value.endsWith('s') ? value : `${value}s`);

const TABLE_FOR_ALIAS = {
  pages: 'pages',
  profile: 'profiles',
  creator: 'profiles',
  granter: 'profiles',
  updater: 'profiles',
  host: 'profiles',
  profiles: 'profiles',
  characters: 'characters',
  character: 'characters',
  missions: 'missions',
  mission: 'missions',
  rules_pdf: 'rules_pdfs',
  rules_pdfs: 'rules_pdfs',
  classes: 'classes',
  class: 'classes',
  badges: 'badges',
  badge: 'badges',
  lfg_posts: 'lfg_posts',
  game_tables: 'game_tables'
};

const KEY_FOR_ALIAS = {
  pages: 'page_id',
  profile: 'profile_id',
  creator: 'creator_id',
  granter: 'granted_by',
  updater: 'updated_by',
  host: 'host_id',
  characters: 'character_id',
  character: 'character_id',
  missions: 'mission_id',
  mission: 'mission_id',
  rules_pdf: 'rules_pdf_id',
  rules_pdfs: 'rules_pdf_id',
  classes: 'class_id',
  class: 'class_id',
  badges: 'badge_id',
  badge: 'badge_id',
  lfg_posts: 'lfg_post_id',
  game_tables: 'game_table_id'
};

// Extract PostgREST-style embeds: `pages:page_id (...)`, `rules_pdf:rules_pdfs!inner(...)`,
// `host:host_id (...)`, `profile:creator_id(name)`. Plain columns are returned
// as-is, so field projection is intentionally ignored — extra fields are
// harmless to callers and keep this shim small.
const parseSelect = (value) => {
  const raw = String(value ?? '*').replace(/\s+/g, ' ').trim();
  if (!raw || raw === '*') return [];
  const embeds = [];
  const pattern = /([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)(?:!\w+)?\s*\(([^)]*)\)|([A-Za-z_]\w*)(?:!\w+)?\s*\(([^)]*)\)/g;
  let match;
  while ((match = pattern.exec(raw))) {
    const alias = match[1] || match[4];
    const target = match[2] || match[4];
    const explicitKey = Boolean(match[2]) && target.endsWith('_id');
    const table = TABLE_FOR_ALIAS[alias] || (explicitKey ? pluralize(alias) : TABLE_FOR_ALIAS[target]) || target;
    embeds.push({
      alias,
      table: TABLE_FOR_ALIAS[table] || table,
      key: KEY_FOR_ALIAS[alias] || (explicitKey ? target : `${singular(table)}_id`),
      inner: /!inner/.test(match[0]),
      array: !explicitKey && alias.endsWith('s')
    });
  }
  return embeds;
};

const attachEmbeds = (rows, embeds) => {
  if (!embeds.length) return rows;
  return rows.reduce((kept, original) => {
    const row = clone(original);
    let innerFailed = false;
    for (const embed of embeds) {
      const related = getStore()[embed.table] || [];
      const keys = [embed.key, `${embed.alias}_id`, `${singular(embed.table)}_id`, 'created_by', 'user_id', 'granted_by'];
      const foreignKey = keys.find((key) => row[key] != null);
      const matches = foreignKey == null
        ? []
        : related.filter((item) => String(item.id) === String(row[foreignKey]));
      if (embed.inner && matches.length === 0) innerFailed = true;
      row[embed.alias] = embed.array ? matches.map(clone) : (matches[0] ? clone(matches[0]) : null);
    }
    if (!innerFailed) kept.push(row);
    return kept;
  }, []);
};

const splitTopLevel = (input) => {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const char of String(input)) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
};

const parseCondition = (condition) => {
  const match = String(condition).match(/^(.+?)\.(eq|neq|is|in|gt|gte|lt|lte|like|ilike|cs|cd|ov)\.([\s\S]*)$/);
  if (!match) return null;
  const [, column, operator, rawValue] = match;
  let value = rawValue;
  if (operator === 'in' && value.startsWith('(') && value.endsWith(')')) {
    value = splitTopLevel(value.slice(1, -1));
  } else if (operator === 'is') {
    if (value === 'null') value = null;
    else if (value === 'true') value = true;
    else if (value === 'false') value = false;
  } else if (/^-?\d+(\.\d+)?$/.test(value)) {
    value = Number(value);
  }
  return { column, operator, value, negate: false };
};

const likeToRegExp = (pattern) => new RegExp(
  `^${String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`,
  'i'
);

const valueAt = (row, column) => column.split('.').reduce((value, part) => (
  value == null ? undefined : value[part]
), row);

const matchesCondition = (row, condition) => {
  const left = valueAt(row, condition.column);
  const { operator, value, negate } = condition;
  if (Array.isArray(left) && !['cs', 'cd', 'ov', 'in'].includes(operator)) {
    const anyMatch = left.some((item) => matchesCondition(
      { [condition.column]: item }, { ...condition, negate: false }
    ));
    return anyMatch !== negate;
  }
  let result = false;
  switch (operator) {
    case 'eq': result = left === value; break;
    case 'neq': result = left !== value; break;
    case 'is': result = left === value; break;
    case 'in': result = Array.isArray(value) && value.some((option) => String(option) === String(left)); break;
    case 'gt': result = left != null && left > value; break;
    case 'gte': result = left != null && left >= value; break;
    case 'lt': result = left != null && left < value; break;
    case 'lte': result = left != null && left <= value; break;
    case 'like': case 'ilike': result = left != null && likeToRegExp(value).test(String(left)); break;
    case 'cs': result = Array.isArray(left) && Array.isArray(value) && value.every((v) => left.includes(v)); break;
    case 'cd': result = Array.isArray(value) && Array.isArray(left) && left.every((v) => value.includes(v)); break;
    case 'ov': result = Array.isArray(left) && Array.isArray(value) && value.some((v) => left.includes(v)); break;
    default: result = false;
  }
  return result !== negate;
};

class MockQueryBuilder {
  constructor(table) {
    this.table = table;
    this.op = 'select';
    this.payload = null;
    this.filters = [];
    this.orders = [];
    this.limitValue = null;
    this.rangeValue = null;
    this.embeds = [];
    this.shape = null;
    this.returning = false;
    this.countRequested = false;
    this.headRequested = false;
    this.conflict = null;
  }

  select(columns = '*', options = {}) {
    this.embeds = parseSelect(columns);
    this.returning = true;
    this.countRequested = Boolean(options.count);
    this.headRequested = Boolean(options.head);
    return this;
  }

  addFilter(column, operator, value, negate = false) {
    this.filters.push({ column, operator, value, negate });
    return this;
  }

  eq(column, value) { return this.addFilter(column, 'eq', value); }
  neq(column, value) { return this.addFilter(column, 'neq', value); }
  is(column, value) { return this.addFilter(column, 'is', value); }
  in(column, values) { return this.addFilter(column, 'in', values); }
  gt(column, value) { return this.addFilter(column, 'gt', value); }
  gte(column, value) { return this.addFilter(column, 'gte', value); }
  lt(column, value) { return this.addFilter(column, 'lt', value); }
  lte(column, value) { return this.addFilter(column, 'lte', value); }
  like(column, value) { return this.addFilter(column, 'like', value); }
  ilike(column, value) { return this.addFilter(column, 'ilike', value); }
  contains(column, value) { return this.addFilter(column, 'cs', value); }
  containedBy(column, value) { return this.addFilter(column, 'cd', value); }
  overlaps(column, value) { return this.addFilter(column, 'ov', value); }
  not(column, operator, value) { return this.addFilter(column, operator, value, true); }

  or(raw) {
    const conditions = splitTopLevel(raw).map(parseCondition).filter(Boolean);
    this.filters.push({ or: conditions, negate: false });
    return this;
  }

  and(raw) {
    for (const condition of splitTopLevel(raw).map(parseCondition).filter(Boolean)) {
      this.filters.push(condition);
    }
    return this;
  }

  order(column, options = {}) {
    this.orders.push({
      column,
      ascending: options.ascending !== false,
      nullsFirst: Boolean(options.nullsFirst)
    });
    return this;
  }

  limit(count) { this.limitValue = count; return this; }
  range(from, to) { this.rangeValue = [from, to]; return this; }
  single() { this.shape = 'single'; return this; }
  maybeSingle() { this.shape = 'maybeSingle'; return this; }

  insert(rows) { this.op = 'insert'; this.payload = rows; return this; }
  upsert(rows, options = {}) {
    this.op = 'upsert';
    this.payload = rows;
    this.conflict = options.onConflict || 'id';
    return this;
  }
  update(values) { this.op = 'update'; this.payload = values; return this; }
  delete() { this.op = 'delete'; return this; }

  matched(rows) {
    return rows.filter((row) => this.filters.every((filter) => (
      filter.or
        ? filter.or.some((condition) => matchesCondition(row, condition))
        : matchesCondition(row, filter)
    )));
  }

  sorted(rows) {
    if (!this.orders.length) return rows;
    return rows.slice().sort((left, right) => {
      for (const order of this.orders) {
        const a = valueAt(left, order.column);
        const b = valueAt(right, order.column);
        if (a === b) continue;
        const direction = order.ascending ? 1 : -1;
        if (a == null) return order.nullsFirst ? -direction : direction;
        if (b == null) return order.nullsFirst ? direction : -direction;
        return (a > b ? 1 : -1) * direction;
      }
      return 0;
    });
  }

  shapeRows(rows) {
    if (this.shape === 'single') {
      if (!rows.length) {
        return {
          data: null,
          error: { code: 'PGRST116', message: 'The result contains 0 rows', details: '', hint: '' }
        };
      }
      return { data: rows[0], error: null };
    }
    if (this.shape === 'maybeSingle') return { data: rows[0] || null, error: null };
    return { data: rows, error: null };
  }

  async execute() {
    const tableRows = getStore()[this.table] || [];
    if (this.op === 'insert' || this.op === 'upsert') {
      const inputs = Array.isArray(this.payload) ? this.payload : [this.payload || {}];
      const created = [];
      for (const input of inputs) {
        let existing = null;
        if (this.op === 'upsert') {
          const conflicts = Array.isArray(this.conflict) ? this.conflict : [this.conflict];
          existing = tableRows.find((row) => conflicts.every(
            (key) => String(row[key]) === String(input[key])
          ));
        }
        if (existing) {
          Object.assign(existing, input);
          created.push(existing);
        } else {
          const row = {
            id: input.id || `${singular(this.table)}-${tableRows.length + 1}`,
            created_at: input.created_at || new Date().toISOString(),
            ...input
          };
          tableRows.push(row);
          created.push(row);
        }
      }
      return this.shapeRows(attachEmbeds(created.map(clone), this.embeds));
    }

    if (this.op === 'update' || this.op === 'delete') {
      const matched = this.matched(tableRows);
      if (this.op === 'delete') {
        for (const row of matched) tableRows.splice(tableRows.indexOf(row), 1);
        return this.shapeRows(this.returning ? attachEmbeds(matched.map(clone), this.embeds) : []);
      }
      for (const row of matched) Object.assign(row, this.payload || {});
      return this.shapeRows(this.returning ? attachEmbeds(matched.map(clone), this.embeds) : []);
    }

    const embedded = attachEmbeds(tableRows, this.embeds);
    const matched = this.sorted(this.matched(embedded));
    const count = matched.length;
    let rows = matched;
    if (this.rangeValue) rows = rows.slice(this.rangeValue[0], this.rangeValue[1] + 1);
    if (this.limitValue != null) rows = rows.slice(0, this.limitValue);
    if (this.countRequested) return { data: this.headRequested ? null : rows, error: null, count };
    return this.shapeRows(rows);
  }

  then(onFulfilled, onRejected) {
    return this.execute().then(onFulfilled, onRejected);
  }
}

const MOCK_TOKENS = {
  'mock-admin-token': 'user-1',
  'mock-auto-token': 'user-1',
  'mock-player-token': 'user-2',
  'mock-gm-token': 'user-3'
};

const toAuthUser = (row) => ({
  id: row.id,
  email: row.email,
  aud: 'authenticated',
  role: 'authenticated',
  created_at: row.created_at,
  user_metadata: { display_name: row.display_name },
  app_metadata: { role: row.role }
});

const userForToken = (token) => {
  if (!token) return null;
  const explicit = MOCK_TOKENS[token];
  if (explicit) return getStore().users.find((user) => user.id === explicit) || null;
  const byId = getStore().users.find((user) => token.includes(user.id));
  if (byId) return byId;
  return String(token).startsWith('mock-') ? getStore().users[0] : null;
};

const auth = {
  getUser: async (token) => {
    const user = userForToken(token);
    return user
      ? { data: { user: toAuthUser(user) }, error: null }
      : { data: { user: null }, error: { message: 'Invalid mock auth token' } };
  },
  getSession: async () => ({ data: { session: null }, error: null }),
  signInWithPassword: async ({ email }) => {
    const user = getStore().users.find((row) => row.email === email) || getStore().users[1];
    return {
      data: { user: toAuthUser(user), session: { access_token: `mock-${user.id}-token` } },
      error: null
    };
  },
  signUp: async ({ email }) => ({
    data: { user: toAuthUser({ ...getStore().users[1], email }), session: null },
    error: null
  }),
  signOut: async () => ({ error: null }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } }, error: null }),
  admin: {
    updateUserById: async (id, attrs) => {
      const user = getStore().users.find((row) => row.id === id);
      if (!user) return { data: null, error: { message: `No mock user ${id}` } };
      if (attrs.email) user.email = attrs.email;
      if (attrs.password) user.password = attrs.password;
      if (attrs.user_metadata) Object.assign(user, attrs.user_metadata);
      return { data: { user: toAuthUser(user) }, error: null };
    }
  }
};

const storageBucket = () => ({
  upload: async (path) => ({ data: { path }, error: null }),
  remove: async () => ({ data: [], error: null }),
  createSignedUrl: async (path) => ({
    data: { signedUrl: `http://127.0.0.1:4010/storage/mock/${path}` },
    error: null
  }),
  getPublicUrl: (path) => ({
    data: { publicUrl: `http://127.0.0.1:4010/storage/mock/${path}` }
  }),
  list: async () => ({ data: [], error: null })
});

const rpc = async (name, params = {}) => {
  switch (name) {
    case 'save_character_atomic': {
      const id = params.p_character_id || params.characterId;
      const row = getStore().characters.find((character) => character.id === id);
      if (row && params.p_character) Object.assign(row, params.p_character);
      return { data: { id, ...clone(params.p_character || {}) }, error: null };
    }
    case 'dup_class':
      return { data: { id: params.new_id }, error: null };
    case 'redeem_class_code_for_user':
      return { data: { ok: true }, error: null };
    default:
      return { data: null, error: null };
  }
};

const makeClient = () => ({
  from: (table) => new MockQueryBuilder(table),
  rpc,
  auth,
  storage: { from: storageBucket }
});

const createMockClients = () => {
  const supabase = makeClient();
  const supabaseAdmin = makeClient();
  return {
    supabase,
    supabaseAdmin,
    anonKey: 'mock-public-key',
    createUserClient: () => supabase
  };
};

module.exports = { createMockClients, resetMockStore, getStore };
