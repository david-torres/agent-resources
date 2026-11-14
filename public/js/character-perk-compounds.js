// Keeps each Ability Perk row's compound <select> in sync with its sibling
// rows: the partial renders the options once server-side, so rows added via
// Add Perk (htmx) or deleted/renamed later would otherwise go stale.
//
// Guarded by a window flag so hx-boost re-execution doesn't stack listeners
// (see character-common.js).
(function () {
  if (window.characterPerkCompoundsBound) return;
  window.characterPerkCompoundsBound = true;

  const positionOf = row => parseInt(row.dataset.position, 10);

  // Add Perk renders every new row with the same position, so repeats are
  // pushed past the group's current max.
  const renumberDuplicates = rows => {
    const seen = new Set();
    let max = Math.max(-1, ...rows.map(positionOf).filter(n => !isNaN(n)));
    rows.forEach(row => {
      let position = positionOf(row);
      if (seen.has(position)) {
        position = ++max;
        row.dataset.position = String(position);
        const input = row.querySelector('input[name="ability_perk_position[]"]');
        if (input) input.value = String(position);
      }
      seen.add(position);
    });
  };

  const refreshGroup = group => {
    const rows = Array.from(group.querySelectorAll('.perk-row'));
    renumberDuplicates(rows);
    rows.forEach(row => {
      const select = row.querySelector('select[name="ability_perk_compounds_with[]"]');
      if (!select) return;
      const selected = select.value;
      const options = [['', '(no compound)']];
      rows.forEach(other => {
        if (other === row) return;
        const position = positionOf(other);
        const name = other.querySelector('.perk-name')?.value.trim();
        const text = other.querySelector('.perk-text')?.value.trim();
        options.push([`position-${position}`, `Compounds with #${position + 1}: ${name || text || ''}`]);
      });
      select.replaceChildren(...options.map(([value, label]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        return option;
      }));
      select.value = options.some(([value]) => value === selected) ? selected : '';
    });
  };

  const refreshAll = () => document.querySelectorAll('.perk-group').forEach(refreshGroup);

  document.addEventListener('htmx:afterSettle', refreshAll);
  document.addEventListener('change', event => {
    if (!event.target.matches('.perk-name, .perk-text')) return;
    const group = event.target.closest('.perk-group');
    if (group) refreshGroup(group);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.perk-row .delete')) return;
    // The row's own handler removes it during this same click.
    setTimeout(refreshAll, 0);
  });
})();
