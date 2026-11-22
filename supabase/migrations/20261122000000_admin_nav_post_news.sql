-- Put "Post News" at the top of the Admin dropdown, shifting the existing
-- Admin links down one. Skips when there is no Admin dropdown or the link is
-- already present, so a rerun never duplicates it or reshuffles positions.
DO $$
DECLARE
    admin_id uuid;
BEGIN
    SELECT id INTO admin_id
      FROM nav_items
     WHERE label = 'Admin' AND type = 'dropdown' AND parent_id IS NULL
     LIMIT 1;

    IF admin_id IS NULL OR EXISTS (
        SELECT 1 FROM nav_items WHERE parent_id = admin_id AND url = '/pages/new?news=1'
    ) THEN
        RETURN;
    END IF;

    UPDATE nav_items SET position = position + 1 WHERE parent_id = admin_id;

    INSERT INTO nav_items (label, type, url, icon, parent_id, position, requires_auth, requires_admin, is_active)
    VALUES ('Post News', 'link', '/pages/new?news=1', 'fas fa-newspaper', admin_id, 0, true, true, true);
END $$;
