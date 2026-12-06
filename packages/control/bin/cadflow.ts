#!/usr/bin/env node
// The `cadflow` command line. Node runs this TypeScript directly, so it needs no build.
import { main } from '../src/cli.ts';

process.exitCode = await main(process.argv.slice(2), {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
});
