# Cloudflare mock deployment source snapshot

This review-only snapshot preserves the exact source inputs used for the 5,000 KRW mock timetable/admin Edge bundles and the Cloudflare-origin mock Edge bundle. It is intentionally isolated from application source paths: copying it does not change the site's existing runtime. No live-bid writer, secrets or credentials are included. The Cloudflare worker configuration describes the active mock cron; do not deploy from this snapshot without independent approval and an updated review.

The untracked working directory used for the mock trial contained files absent from `main` and modified versions of three shared modules (`dual-device-estimate.mjs`, `individual-bid-safety.mjs`, `shopping-catalog-service.mjs`). Updating those shared app modules directly could change unrelated application behavior. This snapshot records them in a separate directory solely for reproducibility; it is not a replacement for integrating and reviewing those changes against current main.

With the repository's `esbuild` 0.28.2 installed, from this directory run:

```sh
./verify-bundles.sh
node --test deliverables/autobid-cloudflare-origin-candidate/cloudflare-source-rpc.test.mjs
```

Expected SHA-256 digests of the uncompressed uploaded source bundles:

- Cloudflare origin Edge: `d65adbd7fad0abffdca36b9cd1471c786ee1e89968805d8374373dd854ad77cc`
- Mock admin Edge: `37cc0f7053d610d05127bbef084cf69a3f014cad92146436adb5c63abbf4bf8c`
- Mock timetable Edge: `adbd544b38d254e72926cb59fa55388af97c13c7a21e2833d87642baeec4e86e`

These hashes match the locally retained reviewed bundles; a source bundle hash alone is not evidence of the bytes serving in the hosted runtime. Verify remote deployment version and authorization separately. DB migrations, role grants, secrets, cron reliability and real-world bid behavior are not validated by this snapshot. Actual bid changes are outside this mock build.
