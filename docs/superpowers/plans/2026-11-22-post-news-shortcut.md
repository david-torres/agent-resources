# Post News Shortcut Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give admins a one-click path to posting a news page: a news-ready form at `/pages/new?news=1`, "Post news" buttons on `/news` and the homepage news box, and "Post News" as the top Admin nav link.

**Architecture:** Reuse the existing page CMS (`routes/pages.js`, `views/page-form.handlebars`). A `news` query flag pre-checks the News box; `POST /pages` redirects news posts to `/news`. The nav link is a `nav_items` row added by migration and mirrored in `supabase/seed.sql`.

**Tech Stack:** Express, Handlebars, Bulma, Supabase/Postgres, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-11-22-post-news-shortcut-design.md`

## Global Constraints

- Shortcut URL is exactly `/pages/new?news=1`.
- Nav item: label `Post News`, type `link`, icon `fas fa-newspaper`, `requires_auth` and `requires_admin` true, child of the `Admin` dropdown at position 0.
- Admin detection in templates uses the existing pattern `(eq profile.role 'admin')`.
- Run unit tests with `bun run test:unit` (scrubs SUPABASE_URL). Commit only named files, never `git commit -a`.

## Review Focus

- `/pages/new?news=1` still requires admin: non-admins get the same rejection as `/pages/new`. (Existing middleware; Task 1 adds no bypass.)
- Editing an existing news page and saving still redirects as before (`POST /pages/:id` unchanged) — only creation changes destination.
- Unticking News on the shortcut form before saving creates a non-news page and redirects to `/pages/manage`. Covered by Task 1 test 3.
- Migration rerun / applied where `Post News` already exists must not duplicate or reshift positions. Covered by Task 3 idempotency guard.
- Homepage with zero news: `home-news` currently renders nothing when empty; admins should still get the button there so the first post is one click. Covered by Task 2 test.

---

### Task 1: News-ready form and redirect

**Files:**
- Modify: `routes/pages.js` (`GET /new` ~line 48, `POST /` ~line 63)
- Modify: `views/page-form.handlebars` (heading line 4, `is_news` checkbox line 74)
- Test: `routes/pages.test.js`, `views/page-form.test.js`

**Interfaces:**
- Produces: `GET /pages/new?news=1` renders `page-form` with `newsShortcut: true` and `title: 'Post News'`. Later tasks only link to the URL.

- [ ] **Step 1: Write failing tests**
  - `views/page-form.test.js`: `the is_news checkbox is checked for a new page when newsShortcut is set` — render with `{ page: null, newsShortcut: true }`; assert `#is_news` checked, `#is_published` checked, `h1` text is `Post News`.
  - `routes/pages.test.js`: `POST /pages with is_news checked redirects to /news` — same body as the existing is_news test; assert `res.status === 302` and `res.headers.get('location') === '/news'`. Update the existing test's comment (line 119) which claims `/pages/manage`.
  - `routes/pages.test.js`: `POST /pages without is_news redirects to /pages/manage` — assert location `/pages/manage`.

- [ ] **Step 2: Run to verify they fail**
  Run: `bun test routes/pages.test.js views/page-form.test.js`
  Expected: the three new tests FAIL.

- [ ] **Step 3: Implement**
  - `GET /new`: `const newsShortcut = req.query.news === '1'`; pass `newsShortcut`, `title: newsShortcut ? 'Post News' : 'Create New Page'`, and matching final breadcrumb label/href.
  - Template: heading `{{#if page}}Edit Page{{else if newsShortcut}}Post News{{else}}Create New Page{{/if}}`; `is_news` checked when `(or page.is_news newsShortcut)`.
  - `POST /`: redirect to `payload.is_news ? '/news' : '/pages/manage'`.

- [ ] **Step 4: Run to verify pass**
  Run: `bun test routes/pages.test.js views/page-form.test.js` → all PASS.

- [ ] **Step 5: Commit**
  `git add routes/pages.js views/page-form.handlebars routes/pages.test.js views/page-form.test.js && git commit -m "feat: news-ready page form at /pages/new?news=1"`

### Task 2: Admin "Post news" buttons

**Files:**
- Modify: `views/news.handlebars`, `views/partials/home-news.handlebars`
- Test: `views/news.test.js`, `views/home.test.js`

**Interfaces:**
- Consumes: URL `/pages/new?news=1` from Task 1; `profile.role` already in both render contexts.

- [ ] **Step 1: Write failing tests**
  - `views/news.test.js`: `admins see a Post news link to /pages/new?news=1` (profile `{ role: 'admin' }`, assert `a[href="/pages/new?news=1"]` present); `non-admins and signed-out viewers do not see Post news` (profile `{ role: 'user' }` and `null`, assert absent).
  - `views/home.test.js`: `admins see Post news in the news box even with no news yet` (`news: []`, admin profile → link present); `non-admins never see Post news on the homepage` (with `NEWS`, user profile → absent).

- [ ] **Step 2: Run to verify they fail**
  Run: `bun test views/news.test.js views/home.test.js` → new tests FAIL.

- [ ] **Step 3: Implement**
  - `news.handlebars`: put the `h1` in a Bulma `level` with a right-side `button is-primary is-small` "Post news" (icon `fas fa-newspaper`) inside `{{#if (eq profile.role 'admin')}}`. Check `eq` is registered in the test's Handlebars instance; register it there if not.
  - `home-news.handlebars`: render the section when `(or news.length (eq profile.role 'admin'))`; add a small "Post news" link next to "See all news" for admins; hide "See all news" when there is no news. Partial uses `../profile`/`@root.profile` as needed for scope.

- [ ] **Step 4: Run to verify pass**
  Run: `bun test views/news.test.js views/home.test.js` → all PASS.

- [ ] **Step 5: Commit**
  `git add views/news.handlebars views/partials/home-news.handlebars views/news.test.js views/home.test.js && git commit -m "feat: admin Post news buttons on /news and homepage"`

### Task 3: Admin nav link (migration + seed)

No unit test (data-only); verified against local DB.

**Files:**
- Create: `supabase/migrations/20261122000000_admin_nav_post_news.sql`
- Modify: `supabase/seed.sql` (Admin children block, ~line 143)

- [ ] **Step 1: Write the migration**
  In a `DO` block: find the `Admin` dropdown (`label = 'Admin' AND type = 'dropdown' AND parent_id IS NULL`); if none, or a child with `url = '/pages/new?news=1'` exists, do nothing. Otherwise `UPDATE nav_items SET position = position + 1 WHERE parent_id = <admin id>`, then insert the row per Global Constraints at position 0.

- [ ] **Step 2: Mirror in seed.sql**
  Add the `Post News` insert as the first Admin child at position 0 and bump the existing Admin children (Manage Pages, Manage Navigation, Unlock Dashboard) by one.

- [ ] **Step 3: Apply locally and verify**
  Confirm `.env` SUPABASE_URL is `http://127.0.0.1:54321`, then `supabase migration up --local`. Run the migration a second time via `psql -f` to check idempotency. Query:
  `select n.label, n.position from nav_items n join nav_items p on p.id = n.parent_id where p.label = 'Admin' order by n.position;`
  Expected: `Post News 0, Manage Pages 1, Manage Navigation 2, Unlock Dashboard 3`, no duplicates.

- [ ] **Step 4: Commit**
  `git add supabase/migrations/20261122000000_admin_nav_post_news.sql supabase/seed.sql && git commit -m "feat: Post News as top Admin nav link"`

### Task 4: Full suite

- [ ] Run `bun run test:unit`; compare failures against the known-red baseline — no new reds.
