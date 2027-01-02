# Acceptance receipt

An acceptance receipt is a one-page HTML summary of an accepted package. You can hand it to a client. It says what was asked, who accepted the work and when, who or what did and checked the work, and what the receipt cannot prove.

It is built from the records Control Rod already holds for the package. It does not add a record, and nothing new is stored on the server. The page in your browser makes it on demand, and the file you download is the only copy.

## Make one

1. Open the package in the review drawer on the board.
2. Select **Acceptance receipt**. A preview opens.
3. Untick any block you do not want to share (see below). The preview changes as you tick.
4. Select **Download HTML** to save the file, or **Print** to print it.

The page first reads each run's egress record; **Download HTML** and **Print** wait until that is done. The download and the print are exactly what the preview shows. The file is named `acceptance-receipt-<package id>-r<revision>.html`. It has no scripts and loads nothing from the network.

The action appears only for an accepted package. That means the package status is accepted, and the latest decision on its current revision is an acceptance (accept, or accept with findings) made by a person. For any other package there is no button.

## What is on it

Always on the receipt:

- **Title and package.** The package id, revision and project.
- **What was accepted.** The decision, who it is recorded as accepted by, and the time (UTC). The receipt does not check a signature in the page, so it does not say "signed". If the step went through under the owner's signing policy, it names the policy and says the decision did not use a passkey of its own. If the person gave a reason, it is shown.
- **Limits of this receipt.** See below.

You can remove these blocks in the preview:

| Block | What it shows |
| --- | --- |
| What was asked | The objective, the deliverables, and anything the package excluded |
| Acceptance criteria | The criteria the package was accepted against |
| Who or what did the work | The Control Rod author run (runtime, model, sandbox, round) |
| Who or what checked it | The pre-check result, method, checker, and whether the checker was independent of the author |
| What the check found | Findings, with any resolution |
| Attestation status | Whether the author run's and the checker's attestations were verified |
| What left the machine | For each data lane, the hosts the runs on this revision connected to and what was refused, from each run's [egress record](daemon.md#the-egress-record), and how many runs have no record |
| Digests | The digest of the package revision, its output and its check record, the output files, and the checked output. If the digest the signer signed differs from the package's current one, both are shown with a note |

## Lines that say "not recorded"

A line the records do not carry says "Not recorded", never a guess. Today:

- **What left the machine** says "Not recorded for 1 of 3 runs", with the reason, for a run with no record, a run whose egress filter was off, and a run whose record could not be read. It never counts such a run as one that connected to nothing. It covers the runs on the accepted revision only, and it lists only connections by programs that honour the proxy settings.
- **Authored outside Control Rod** always says "Not recorded yet". Control Rod has no way to record work done elsewhere yet. Issue #132 will fill it.
- A pre-check is shown only if it was made on the accepted revision. If the one on record is for another revision, the checker and findings blocks say "Not recorded" and the limits block says no check on this revision was found.
- Other lines say "Not recorded" when the package has no such record: no succeeded author run for this revision, no sandbox on the run, no pre-check, no checker runtime or independence result, no attestation result, no deliverables or criteria.

## What it does not claim

These four limits are printed on every receipt. The first three come from [boundary.md](boundary.md). The fourth is the receipt's own statement about where its facts come from.

- It is not a quality assurance record by itself. A customer's QA program decides whether Control Rod's records serve as quality records, and under what controls.
- It is not issued for construction. A licensed person issues it for construction through the customer's document control.
- It is not a certification and makes no claim of compliance with any standard.
- It shows what Control Rod's own records say. The record chain is local and not witnessed by anyone else.

The owner chooses what to share. When any block is removed, the limits block gains one line naming the blocks left off, by their labels only: "The owner left these parts of the record off this receipt: Who or what checked it; What the check found." With nothing removed the line is absent. A receipt with blocks removed is not the full record.

The same receipt data and the same choice of blocks give the same bytes, in any browser and any locale. That holds for the same version of the app, because the page code that builds the receipt ships with the app. A time recorded without a time zone is shown as recorded and labelled, never read as local time.

## How a recipient verifies it

The receipt itself is not proof. Verification works on the package's inclusion proof, not on the HTML.

A receipt made from the review drawer has no inclusion proof loaded, so it says: "This receipt was made without the package's inclusion proof, so it cannot be checked on its own. Ask the owner for this package's proof bundle; pnpm cr verify checks it offline." Do not read that as a failed check. It means this page had nothing to check against.

To verify, the owner opens the **Records** page, enters the package id under "Prove a package is in the record", selects **Prove it**, and then **Download the proof bundle**. The drawer does not offer the proof. The recipient runs `pnpm cr verify` on it. The command recomputes every digest and link in the record chain and checks the seal's signature. It does not judge the quality of the work. [auditing.md](auditing.md) explains how, including how to confirm the signing key from a source other than the file. The digests on the receipt let the recipient match it to the proof's package revision.
