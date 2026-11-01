# Auth email templates

Minimal Lux styling: white panels, charcoal accents, uppercase headings and square buttons. Styles are inline and layouts use presentation tables for email clients. Nunito Sans uses a system fallback when unavailable; there are no remote fonts, images, or tracking assets.

Open `preview.html` to view all six emails with sample links and a sample code. Edit the individual HTML files as the source of truth. After editing, regenerate the preview and `hosted-config.json` or update them to match.

`supabase/config.toml` loads the HTML files for local development. Hosted projects require a separate update: copy the HTML and subjects into Authentication → Email Templates, or PATCH the Auth configuration endpoint with `hosted-config.json` using a Supabase management access token. The JSON only updates these six email bodies and subjects; it does not change SMTP, confirmation requirements, or redirect configuration.

The templates preserve Supabase's `{{ .ConfirmationURL }}` verification links. Reauthentication uses `{{ .Token }}`. Do not substitute a site URL for a verification link. Keep email-provider click tracking disabled for authentication links.

These files fix the missing HTML document markup. They do not add a `text/plain` MIME part or change From/To headers; those are controlled by the delivery service. Sender domain reputation and SPF/DKIM/DMARC also require separate provider/DNS configuration. No hosted configuration has been applied by adding these files.

Supabase template reference: https://supabase.com/docs/guides/auth/auth-email-templates
