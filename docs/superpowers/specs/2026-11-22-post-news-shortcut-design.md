# Post News Shortcut — Design

## Intent
Posting news today means Manage Pages → New Page → remembering to tick the
off-by-default "News" box. Admins want a direct path to posting a news page.

## Goals
- One click from where admins already are to a news-ready form.
- "Post News" is the top link of the Admin nav dropdown.

## Non-goals
- No slimmed-down news editor; the existing page form is reused.
- No change to how news is stored (`pages.is_news`).

## Approaches
- **Migration + seed (chosen):** insert the nav item under the existing
  `Admin` dropdown at position 0, shifting siblings down; mirror in
  `supabase/seed.sql`. Keeps prod and local in sync.
- Add via the Manage Navigation UI: no code, but local and prod drift.
- Hard-code in `views/partials/nav.handlebars`: bypasses the DB-driven nav.

## Design
1. `GET /pages/new?news=1` renders `page-form` with News and Published
   pre-checked and the heading/title "Post News".
2. `POST /pages` redirects to `/news` when the created page is news;
   otherwise to `/pages/manage` as today.
3. Admin-only "Post news" button linking to `/pages/new?news=1` on the
   `/news` index and in the homepage news box (`home-news` partial).
4. Migration: insert `Post News` (`link`, `/pages/new?news=1`,
   `fas fa-newspaper`, `requires_auth` + `requires_admin`) as child of the
   `Admin` dropdown at position 0, shifting existing children by +1.
   Idempotent (skip if a child with that URL exists). Same row in seed.sql.

## Tests
- Shortcut form opens with News checked; saving a news page lands on `/news`.
- Non-admins never see the "Post news" button.

## Left to the builder
Exact button placement/styling within each box, following existing Bulma
patterns.
