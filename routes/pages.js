const express = require('express');
const router = express.Router();
const { registerUuidParams, isValidUuid } = require('../util/validate');
registerUuidParams(router, ['id']);

const {
    getPages,
    getPageBySlug,
    getPage,
    createPage,
    updatePage,
    deletePage,
    canViewPage
} = require('../models/pages');
const { isAuthenticated, requireAdmin, authOptional } = require('../util/auth');
const { sendError } = require('../util/http-error');

const normalizeBoolean = (value, fallback = false) => {
    if (value === undefined || value === null) return fallback;
    if (typeof value === 'boolean') return value;
    const normalized = String(value).toLowerCase();
    return ['true', '1', 'on', 'yes'].includes(normalized);
};

// Admin routes - must come before the slug route to avoid conflicts

// Admin: List all pages for management
router.get('/manage', isAuthenticated, requireAdmin, async (req, res) => {
    const { profile } = res.locals;

    const { data: pages, error } = await getPages({}, res.locals.supabase);
    if (error) {
        return sendError(req, res, error, { message: 'Failed to load pages' });
    }

    return res.render('pages-manage', {
        profile,
        title: 'Manage Pages',
        pages: pages || [],
        activeNav: null,
        breadcrumbs: [
            { label: 'Manage Pages', href: '/pages/manage' }
        ]
    });
});

// Admin: Show create form
router.get('/new', isAuthenticated, requireAdmin, async (req, res) => {
    const { profile } = res.locals;
    const newsShortcut = req.query.news === '1';
    const title = newsShortcut ? 'Post News' : 'Create New Page';

    return res.render('page-form', {
        profile,
        title,
        page: null,
        newsShortcut,
        activeNav: null,
        breadcrumbs: [
            { label: 'Manage Pages', href: '/pages/manage' },
            { label: title, href: newsShortcut ? '/pages/new?news=1' : '/pages/new' }
        ]
    });
});

// Admin: Create new page
router.post('/', isAuthenticated, requireAdmin, async (req, res) => {
    const { profile } = res.locals;
    const { title, slug, content, access_level, is_published, is_news } = req.body;

    if (!title) {
        return sendError(req, res, null, { status: 400, message: 'Title is required' });
    }

    const payload = {
        title: title.trim(),
        slug: slug?.trim() || null, // Will be auto-generated if not provided
        content: content || '',
        access_level: access_level || 'public',
        is_published: normalizeBoolean(is_published, false),
        is_news: normalizeBoolean(is_news, false),
        created_by: profile?.id || null
    };

    const { data: page, error } = await createPage(payload, res.locals.supabase);
    if (error) {
        return sendError(req, res, error, { message: 'Failed to create page' });
    }

    const showsOnNews = payload.is_news && payload.is_published;
    return res.redirect(showsOnNews ? '/news' : '/pages/manage');
});

// Admin: Show edit form
router.get('/:id/edit', isAuthenticated, requireAdmin, async (req, res) => {
    const { profile } = res.locals;
    const { id } = req.params;

    const { data: page, error } = await getPage(id, res.locals.supabase);
    if (error || !page) {
        return sendError(req, res, error, { status: 404, message: 'Page not found' });
    }

    return res.render('page-form', {
        profile,
        title: 'Edit Page',
        page,
        activeNav: null,
        breadcrumbs: [
            { label: 'Manage Pages', href: '/pages/manage' },
            { label: 'Edit Page', href: `/pages/${id}/edit` }
        ]
    });
});

// Admin: Update existing page
router.post('/:id', isAuthenticated, requireAdmin, async (req, res) => {
    const { id } = req.params;
    const { title, slug, content, access_level, is_published, is_news } = req.body;

    const { data: existingPage, error: loadError } = await getPage(id, res.locals.supabase);
    if (loadError || !existingPage) {
        return sendError(req, res, loadError, { status: 404, message: 'Page not found' });
    }

    const updates = {
        title: title?.trim() || existingPage.title,
        slug: slug?.trim() || null, // Will be auto-generated if not provided
        content: content || existingPage.content,
        access_level: access_level || existingPage.access_level,
        // An unchecked HTML checkbox submits nothing -- there is no
        // "is_published=off"/"is_news=off" in the body, the key is just
        // absent. views/page-form.handlebars:15 is the ONLY thing that POSTs
        // here (no partial-update API caller exists), so absent unambiguously
        // means the admin unchecked the box. Falling back to the existing
        // value here would make unchecking a permanent no-op -- once
        // published/news, always published/news. Do not restore the
        // existingPage.* fallback for these two fields.
        is_published: normalizeBoolean(is_published, false),
        is_news: normalizeBoolean(is_news, false)
    };

    const { error } = await updatePage(id, updates, res.locals.supabase);
    if (error) {
        return sendError(req, res, error, { message: 'Failed to update page' });
    }

    return res.redirect('/pages/manage');
});

// Admin: Delete page
router.delete('/:id', isAuthenticated, requireAdmin, async (req, res) => {
    const { id } = req.params;

    const { error } = await deletePage(id, res.locals.supabase);
    if (error) {
        return sendError(req, res, error, { message: 'Failed to delete page' });
    }

    return res.status(204).send();
});

// Public route: View page by slug (must be last to avoid matching admin routes)
router.get('/:slug', authOptional, async (req, res) => {
    const { profile, user } = res.locals;
    const { slug } = req.params;

    // Exclude admin paths
    if (slug === 'manage' || slug === 'new') {
        return sendError(req, res, null, { status: 404, message: 'Page not found' });
    }

    // Check if slug looks like a UUID (to avoid conflicts with edit route)
    if (isValidUuid(slug)) {
        // If it's a UUID, try to find by ID first (for backwards compatibility)
        // But this shouldn't normally happen since slugs shouldn't be UUIDs
        const { data: pageById, error: idError } = await getPage(slug, res.locals.supabase);
        if (!idError && pageById) {
            // Redirect to slug-based URL if page exists
            return res.redirect(`/pages/${pageById.slug}`);
        }
        // If not found by ID, continue to try as slug
    }

    const { data: page, error } = await getPageBySlug(slug, res.locals.supabase);
    if (error || !page) {
        return sendError(req, res, error, { status: 404, message: 'Page not found' });
    }

    // Check if user can view this page
    const { data: canView, error: accessError } = await canViewPage(
        {
            userId: user?.id || null,
            role: profile?.role || null
        },
        page
    );

    if (accessError) {
        return sendError(req, res, accessError, { message: 'Unable to verify access' });
    }

    if (!canView) {
        return sendError(req, res, null, { status: 403, title: 'No access', message: 'You do not have access to this page' });
    }

    return res.render('page-view', {
        profile,
        title: page.title,
        page,
        activeNav: null,
        breadcrumbs: [
            { label: page.title, href: `/pages/${slug}` }
        ]
    });
});

module.exports = router;
