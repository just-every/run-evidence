# Adapt Evidence to your business

Work in a separate checkout for each business you are trying. Start with
`rer dev` from its root and finish owner setup through the private local
entry. Test the change on the owner and visitor routes before considering a
hosted setup.

## Set the installed brand

Edit `src/branding.json` before starting or rebuilding. Set `name` to your
installation name and `primaryColor` to a six-digit hex colour. Those values
also supply the installer’s `APP_NAME` and `PRIMARY_COLOR` defaults. Set the
optional `trustDescription` to the short paragraph visitors should read on
`/trust`. The owner desk and shared review and Trust pages take their names
and action accents from this configuration. The public seed run site and the
Lobby masthead identify Evidence.

## Add a category and workflow

Use **Trust updates → Add a category** for a new category on customer-facing
updates. The slug is the stored identifier. Choose it once and use the
display name in copy. The draft form, update table and published Trust page
show the label. The owner’s **Search by title or category** matches the label
or slug within the update list. The same search is available through
`GET /api/trust?q=...`. Visitors can filter published updates with
`/trust?category=<slug>` after the owner enables the Trust center and approves
and publishes an update. An owner’s update JSON export records the slug.
The Evidence archive carries the category records as well as the updates.

Under **Trust updates → Settings**, set **Subprocessor advance notice
(days)** to your business’s required lead time. The initial setting is 30.
New drafts enforce that many UTC calendar days from the draft date and
store the rule with the draft. Approval checks the stored lead time again
against the approval date. For a local trial, create a draft with an
effective date inside the lead time, then retry with a valid date. Publishing
a subprocessor notice also sends mail and needs HTTPS and a configured sender.

The repository includes a complete local walkthrough in
`examples/saltmarsh-outdoor/README.md`. For a product change, use the owner
and visitor doors in `tests/adaptation.mjs` as a test pattern, then refresh
the source recipe and lock as described in `OPERATIONS.md`.
