# Harbour & Vine

Harbour & Vine is a fictional Melbourne wine bar and bottle shop with 18 staff.
Fitzroy has the main cellar and tasting bar. Carlton has a smaller bar and a
bottle shop. Each venue's duty manager reviews the cellar temperature log at
the weekly handover and keeps the signed log for the owner.

## Try the example

Use a separate checkout of Evidence for the example. From its root, select the
example before starting it:

```sh
cp examples/harbour-and-vine/branding.json src/branding.json
cp examples/harbour-and-vine/evidence-profile.json src/evidence-profile.json
rer dev
```

Finish setup from the private owner link. The Lobby shows Harbour & Vine and
describes both venues. The signed-in desk uses a burgundy accent and describes
the weekly sign-offs.

1. On the Proof desk, add **Review cellar temperatures** in the **Operations**
   group. Choose **Fitzroy** as Venue and enter **Signed cellar log** as the
   named proof. Confirm **weekly** is preselected. Save the control.
2. Create **Check bottle shop stock variances** for **Carlton**, with
   **Signed variance sheet** as the proof. The cadence remains editable.
3. Return to the Proof desk and search for `fitzroy`. The cellar control
   appears with its Venue and the Carlton control is absent. Clear the search
   to see both.
4. Open **Control definition & mappings**, then **Export definitions and
   mappings (JSON)**. Check that `scope` contains the venue. Use the whole
   Evidence archive and the erasure journal for recovery.

Venue choices are initial control scope. Add or remove venues under **Scope**
on the control definition page when responsibility changes. An installation
with an existing control can use the same page to add its first venue.

[Adaptation and upgrade guide](../../docs/ADAPT-EVIDENCE.md)
