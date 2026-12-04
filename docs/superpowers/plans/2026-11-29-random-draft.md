# Random Draft Character Format — Implementation Plan (issue #145)

## Context

Issue #145 asks for a character-creation mode that works like opening card packs: X packs, each with 1 class plus n items and m abilities, following the Aspiring/Aspirant rules. (The lootbox idea is deferred.) The user's decisions:

- Draft is offered for **both** Aspiring and Aspirant, and each mode's rules decide what is legal.
- **All packs open one after another with a fun animation.** Then **every revealed card stays available** to build from. You don't keep just one card per pack.
- Packs hold class abilities, class gear (Signatures), **and non-class gear** (common items).
- The pack sizes should leave the player **a real choice** among the random cards.

Outcome: a player clicks "Random Draft", watches the packs open, then builds a character in the existing wizard. The wizard offers only the drafted cards, and the existing economy and validation apply unchanged.

Branch: `145-random-draft-character-format` (from `main` @ `dba6755`). On approval, step 0 copies this plan to `docs/superpowers/plans/2026-11-29-random-draft.md`, following the repo's convention.

## Rules this has to satisfy (existing code, unchanged)

| | Aspiring | Aspirant |
|---|---|---|
| Class | Invented: 3 Signatures from 3 different classes, 2 Core from 2 different classes, 1 Advanced (`validateAspiringBuild`, `services/character/input.js:781`) | One real class |
| Merx grant | 10 (`util/merx-economy.js` `CREATION_GRANT`) | 12 |
| Perk grant | 3 (`util/perk-economy.js` `PERK_GRANT`) | 1 |
| Prices | Signature own 2 / cross 3, common item 1; Core own 1, Advanced own 2 | Same Merx table; 3 own-class Cores free (`FREE_CORE_ABILITIES`), cross Core 3 / Adv 4 |

## Pack math (as built: `DRAFT_PACKS` in `util/random-draft.js`)

Found while building: **every class prints exactly 3 Core abilities**. Advent classes print 6 Signatures and no Advanced; Aspirant-format classes print 3 Advanced. An Aspirant character gets all 3 of its own Cores free, so Cores can't be a draft choice, and only Aspirant-format classes can supply an Advanced ability. With that, the packs were settled as:

| | Aspiring | Aspirant |
|---|---|---|
| Packs | 3, each a full spread | 3, one per class |
| Class card | none: each card is labelled with its source class | 1 per pack |
| Signatures | 3 per pack, from 3 different classes | 4 per pack: 2 from the pack's class, 1 from each other dealt class |
| Core | 2 per pack, from 2 different classes | none: the class card brings its Cores |
| Advanced | 1 per pack, from a class that prints one | none |
| Common items | not dealt: the wizard's normal shop | 1 per pack (1 Merx), no repeats |
| **Cards in total** | **18** (6 per pack) | **18** (6 per pack) |

- **Aspirant: the class card is a real pick and sets the discounts.** Choosing a pack's class card makes it the character's class. Its Core abilities come free (`FREE_CORE_ABILITIES`), and its Signatures cost the own-class price (2 Merx vs 3 cross-class). With 12 Merx, all 3 own Signatures (6) leave 6 Merx for 2 cross-class Signatures or up to 6 common items. Every revealed card stays available.
- **Aspiring: three spreads to choose from.** Each pack is a complete random spread of the three Signatures, two Core abilities and one Advanced ability `validateAspiringBuild` requires. Three packs are dealt without repeating a card, so the player chooses which spread's worth of cards to keep. The wizard is narrowed to the whole deal and starts with empty slots rather than a pre-filled build.

**Why one common per Aspirant pack (revised 2026-12-01):** Signatures cost 2 (own class) or 3 (cross-class), and the grant is 12. With only 2s and 3s on the board, about 45% of random pick orders strand 1–2 Merx with nothing affordable (e.g. 1 own + 3 cross = 11), and no own/cross ratio changes that. One 1-Merx common per pack brings it to about 4%, and a stranded 1 Merx still buys a Mod in the wizard. To keep packs at 6 cards, the common replaced an off-class Signature (2 own + 2 cross rather than 2 + 3): the picked class still has 4 own-priced Signatures on the table either way, and each pack stays anchored on its class card.

**Eligibility:** an Aspirant pack needs a class with at least 3 Signatures. An Aspiring deal needs enough distinct cards for three spreads: three Signatures from different classes, two Cores from different classes and one Advanced ability per pack, with no repeats across packs. If the user's roster falls short, the draft page says so and links to the regular wizard.

## Approach

The draft is a front end that **narrows the wizard's catalogue**. It doesn't replace the wizard. The server generates the pool from a seed. The wizard receives the seed, and the server re-derives the same pool to filter the data it sends and to check the save.

### Task 1: Draft engine — `util/random-draft.js` (new, pure)
- `DRAFT_PACKS = { aspiring: {...}, aspirant: {...} }`, holding the composition above.
- `makeRng(seed)`: a small seeded PRNG such as mulberry32, so a pool can be re-derived exactly.
- `eligibleClasses(roster, mode)`, `drawPacks({ roster, mode, seed, commonItems })` → `[{ classId, className, signatures[], core[], advanced[], common[] }]`.
- `poolOf(packs)` → name sets per class/kind for filtering and verification.
- Tests: `util/random-draft.test.js`. Same seed gives the same packs. No duplicates. Each Aspiring pack follows the different-classes rules and no card repeats across the three packs. Thin rosters are rejected. Draws stay within the roster given.

### Task 2: Draft page — route + view + animation
- `routes/characters.js`: `GET /characters/draft?mode=aspiring|aspirant` (`isAuthenticated`, same `hasAspirantAccess` gate / `sendAspirantUnlock` as `/wizard`). It creates a seed and renders the packs.
- `views/character-draft.handlebars` + `public/js/character-draft.js`: packs open one after another (CSS flip/burst with staggered card reveal, honouring `prefers-reduced-motion`), then a combined pool view grouped by class. In Aspirant the class card is shown as the "pick your class" card, and in Aspiring the class is the group header. A "Build character" button sends the player on → `/characters/wizard?mode=<m>&draft=<seed>&fresh=1`.
- `views/character-new-selector.handlebars`: add a "Random Draft" option for Aspiring and Aspirant. It shows the lock icon when there is no access, same as the existing buttons.
- Tests: `views/character-draft.test.js` and route tests (gate, invalid mode → 400, thin roster message).

### Task 3: Wizard narrowed to the draft
- `GET /characters/wizard` (`routes/characters.js:338`): when `draft` is present and mode is aspiring/aspirant, re-derive the pool with `drawPacks` and filter `wizardClasses` and `shopClasses`, and each class's `class_gear`/`abilities`/`advanced_abilities` (and `_html` twins), plus `commonItemsHtml`, down to the pool. Pass `wizardData.draft = { seed }`. Aspirant's kiosk then shows only the 3 drafted classes. Aspiring's builder dropdowns (`buildableClasses`, `itemsForClass`, …, `public/js/character-wizard.js:~1760`) only see the drafted cards; the old auto-fill from the dealt build is removed so the player chooses which cards to keep.
- `public/js/character-wizard.js`: include `draft_seed` in `serializePayload` (~line 4140). Keep the draft seed in the localStorage draft so Resume returns to the same pool. Show a small "Drafted" badge.
- Aspirant keeps each dealt class's full ability lists (its Cores come with the class card); only Signatures, classes and common items are narrowed.

### Task 4: Server-side verification on save
- `POST /characters/wizard` (`routes/characters.js:507`): if `draft_seed` is present, re-derive the pool. Reject with 400 any class, Signature, ability or common item outside it, with a friendly message. Run this after `normalizeWizardPayload` and before `createCharacter`. Put the check in `util/random-draft.js` (`verifyAgainstDraft(payload, pool)`) so it can be unit-tested.
- Store nothing new: the character is an ordinary aspiring/aspirant character. Optionally, record `creator_mode` as-is plus a note. This plan adds no new column.
- Known limit: if the roster changes between draft and save, the pool won't re-derive the same way, and the player gets "This draft has expired — start a new one."
- Tests: in `routes/character-wizard-aspiring.test.js` and a new `routes/character-wizard-draft.test.js`, a drafted payload passes and an off-pool item is rejected, for each mode.

### Deferred
- Lootbox (bonus pack / reroll): a follow-up issue.
- Player-configurable pack counts.

## Files

New: `util/random-draft.js`, `util/random-draft.test.js`, `views/character-draft.handlebars`, `views/character-draft.test.js`, `public/js/character-draft.js`, `routes/character-wizard-draft.test.js`, `docs/superpowers/plans/2026-11-29-random-draft.md`.
Modified: `routes/characters.js`, `public/js/character-wizard.js`, `views/character-new-selector.handlebars`, `public/css/styles.css`.
Reused: `filterClassDataForUser`, `latestClassVersions`, `withoutForkedAdventClasses`, `hasAspirantAccess`/`sendAspirantUnlock`, `economyFor`, `validateAspiringBuild`, `commonItemList`, `economyFigures`/`perkFigures`.

## Verification

1. `bun install`, then `bun run test:unit`: the new engine/verification tests plus the existing wizard tests stay green.
2. Run the app (the `run` skill / `bun run dev`) against local Supabase. From `/characters/new`, open a Random Draft for each mode, watch the pack animation (and check reduced-motion), build and save. Confirm the character sheet shows only drafted cards and the Merx/Perk totals are right.
3. Tamper check: post a wizard payload with an off-pool Signature, which must get a 400.
4. Existing e2e (`e2e/`, Playwright) for the wizard still passes. Add one happy-path draft spec if time allows.

## Follow-up (2026-12-03): keep spending after the Class is built

- **Aspiring "Counts as class item".** Every sorted Signature on the Aspiring board has this checkbox. Checked, it is one of the three Signatures that make the Class (own-class price). Unchecked, it moves to a new **Extra items** box and is bought at the cross-class price (pg. 90: a fourth Signature is not part of the Class). Once the three class places are full, the next Signature goes to Extra items by itself, so the player can keep picking until the Merx runs out.
- **Enchantment and Mods on the board.** A sorted Signature (either mode) gets an Enchantment select (None / Default, when the card prints one / Custom with a name and text) and a tag list of up to two Mods. Prices come from `util/merx-economy.js` (shipped to the page as `#draftEconomy`) and follow the card's tier.
- **Link format.** A Signature pick may carry a fourth field, base64(JSON) `{ x, e, m }` (extra, Enchantment, Mods). `verifyPicks` returns extras as `picks.extraSignature`. It rejects duplicates, more than two Mods and a Default Enchantment on a card that prints none. The wizard sends extras as gear even when Assign is unchecked, because they are plain purchases. `aspiring_signatures` stays the three class picks, so the server prices extras cross-class.
- **Abilities cost Perks, decided per card (2026-12-04).** On the Aspiring board an ability pick is priced in Perks (Core 1, Advanced 2, from the 3-Perk grant), never Merx. Each pick has "Acquire this ability", ticked by default when the Perks cover it. All three picks define the Class (`aspiring_abilities`), and only the ticked ones are owned (`abilities`), so a drafted save no longer breaks the server's Perk limit (it used to fail with "4 Perks spent of 3 earned"). The link carries an unticked pick as `{ u: 1 }`. The old "Assign Perks & Merx" checkbox is gone: Signatures are always bought, and an `assign` parameter on an old link is ignored.
- **Colours.** Only the kind is colour coded: a thin top border for items (yellow), Core abilities (cyan) and Advanced abilities (blue). A picked card has no stripe.
