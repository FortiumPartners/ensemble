#!/bin/sh
# Ignores trailing package-runner arguments; names the fixture test explicitly for Node 22/24.
[ -d test ] || { echo "no tests yet"; exit 0; }
exec node --test --test-reporter=tap test/slugify.test.js
