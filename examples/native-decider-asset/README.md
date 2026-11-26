# Native Decider asset example

This small CLI project loads a declared Decider control-behavior fragment from
disk. The source names its manifest ID and supplies red and green Networks;
project-relative paths and verified asset bytes stay in the host CLI.

From the repository root, run:

```sh
npm run cli -- check --project examples/native-decider-asset/comblang.json
npm run cli -- test --project examples/native-decider-asset/comblang.json
npm run cli -- blueprint export --project examples/native-decider-asset/comblang.json
```

The test covers a true branch, an ELSE branch, ordered output rows, explicit
red/green masks, and the existing one-tick Decider behavior. Each command reloads
and verifies the asset from the project directory. Export uses the standard
Decider projection, so supported behavior and masks are retained while numeric
formatting and omitted defaults are normalized; it does not promise byte-for-byte
preservation of the asset JSON.

The project selects the checked-in Space Age 2.1.24 prototype database for its
Decider entity profile. The CLI runs do not launch Factorio.
