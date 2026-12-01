# Saltmarsh Outdoor Co.

Saltmarsh is a fictional online gear retailer with a twelve-person team and a
small warehouse in Rockland, Maine. The warehouse handles returns in-house.
Saltmarsh wants customers to find its returns data-handling updates separately
and gives them 45 days’ notice of changes to processors that receive their
information, including any seasonal returns provider.

## Start an isolated local installation

From an Evidence checkout with RER installed, run:

```sh
git worktree add --detach ../saltmarsh-evidence HEAD
cd ../saltmarsh-evidence
cp examples/saltmarsh-outdoor/branding.json src/branding.json
rer dev
```

Open the private `RER_OPEN` link locally and finish owner setup if prompted. The
owner desk and the shared review frame use Saltmarsh’s name and forest-green
accent. This checkout has its own owner and database.

## Create, find and export the update

1. Open **Trust updates** at `/app/trust`. Under **Settings**, enter the postal
   address from [trust.json](trust.json), set **Subprocessor advance notice
   (days)** to **45**, and enable the public trust center. Leave confirmation
   emails off. These switches apply to this local installation.
2. Under **Add a category**, enter **Returns & Refunds** and slug
   `returns-refunds`. Select the new category under **Draft an update**. Use
   the title and text in [trust.json](trust.json) and save the draft.
3. Search for `returns & refunds` or `returns-refunds` under **Drafts and
   published updates**. Open **Handling return labels** and select
   **Export notice, approval and delivery records**. The update’s
   `category` is `returns-refunds`. The full Evidence archive also carries
   the category label and the notice setting.
4. As owner, approve and publish the fictional update with both notification
   checkboxes clear. Open `/trust?category=returns-refunds` in a signed-out
   browser. Check the Saltmarsh name, green accent, returns copy and category.
5. In **Subprocessor changes**, enter the example provider and choose an
   effective date 30 days after today (UTC). Saving is refused. Change it to
   45 days after today and save the draft. Leave it as a draft. Local HTTP
   supports drafting and the date check. Notice approval requires HTTPS and
   a configured sender.

Run `rer dev --stop` from the example checkout when done. For an automated
check using the same example data, run `node tests/adaptation.mjs` from an
installed checkout.
