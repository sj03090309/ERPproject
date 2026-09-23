# Customer transaction charts

## Scope and presentation

- Home: delivery-date trend (8 weeks / 6 months, amount / count) and confirmation status.
- Chart links open `/deliveries` with date or confirmation filters. Keyboard and touch use native links/buttons.
- Submission preparation: registered amounts grouped by recorded due date; selecting a period filters the table. Changing periods clears the previous submission selection explicitly.
- Palette: paper `#f4f7fa`, white `#ffffff`, ink `#172b42`, teal `#176b64`, amber `#986300`, rose `#b83246`. Existing Korean system font and tabular numerals; no decorative illustration or chart package.
- Immediate tasks remain ahead of charts. On narrow screens, the trend starts at the newest period and allows horizontal scrolling to earlier periods. Chart controls are at least 44px.

## Data boundaries

- Reuses the existing authenticated `state` response. No new endpoint, dependency, tracking call, migration or production data mutation.
- Customer home/task/footer links disable speculative prefetch, like the existing business navigation. Opening the home chart does not proactively load unrelated audit/trust/confirmation routes.
- Company ownership is resolved before correction lineage. Only current records contribute; cancellations are excluded. A correction does not inherit the superseded record's confirmation.
- Supplier drilldowns now show their own supplier records; buyer views show their own buyer records. Only the buyer can record confirmation, backed by existing server authorization.
- Exact four-decimal amounts are summed with BigInt. Only bounded bar proportions become floating-point numbers; labels preserve exact amounts.
- Weekly buckets begin Monday. Dates and due windows use the Korean calendar reference date; current week/month ends today and is explicitly partial. Future-dated deliveries are excluded from the trend, not from the current-record list.
- Due amounts do not claim payment, unpaid balance or delinquency. No receipt data is inferred.
- `truncated` is shown beside each chart as a recent-1,000-record subset, never full performance. Empty data renders zeros/empty guidance, not demo records.

## Verification

- Six new unit tests: ownership/correction/cancellation, exclusive confirmation states, year/leap-month boundaries, exact due windows, very large/fractional amounts, and URL-filter validation.
- Browser regression helper checks real Go gateway records through chart -> filtered table, supplier read-only confirmation, cleared hidden selections, empty/truncated fixtures and keyboard access.
- Mobile helper checks 320px width, iPhone/WebKit and Pixel/Chromium emulation, tap controls and filter results. Physical iOS/Android devices and hosted MFA are not emulated by this suite.
- Existing browser-test failure logging now reports the original exception before cleanup so a secondary PGlite teardown failure cannot hide the first failure in CI logs. This diagnostic change alone is not proof of a WebKit login fix.
- Local calculation-only sample, 1,000 records with maximum-size amounts, 100 measured iterations after 20 warmups: median 2.85ms and p95 11.86ms on this development host. This is not a physical-phone or end-to-end performance measurement.

The concrete run/deployment results are reported at handoff; this document describes the implementation and test coverage, not an unconditional production certification.
