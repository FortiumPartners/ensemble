#!/usr/bin/env node
/**
 * Validate a JSON file against a JSON Schema (draft-07) with ajv + ajv-formats.
 *
 * Replaces `npx ajv validate -c ajv-formats -s <schema> -d <data>`: ajv-cli
 * pinned glob 7 and inflight, which are deprecated, and this repo only ever
 * used it for single-file validation.
 *
 * Usage: node scripts/validate-json-schema.js <schema.json> <data.json>
 * Exit 0 when valid, 1 when invalid, 2 on usage or read errors.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const Ajv = require('ajv');
const addFormats = require('ajv-formats');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main(argv) {
  const [schemaFile, dataFile] = argv;
  if (!schemaFile || !dataFile || argv.length !== 2) {
    console.error('Usage: node scripts/validate-json-schema.js <schema.json> <data.json>');
    return 2;
  }

  let schema;
  let data;
  try {
    schema = readJson(schemaFile);
    data = readJson(dataFile);
  } catch (err) {
    console.error(`Cannot read input: ${err.message}`);
    return 2;
  }

  const ajv = new Ajv();
  addFormats(ajv);
  const validate = ajv.compile(schema);

  if (validate(data)) {
    console.log(`${path.normalize(dataFile)} valid`);
    return 0;
  }
  console.error(`${path.normalize(dataFile)} invalid`);
  console.error(ajv.errorsText(validate.errors, { separator: '\n', dataVar: 'data' }));
  return 1;
}

process.exit(main(process.argv.slice(2)));
