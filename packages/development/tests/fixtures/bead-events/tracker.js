'use strict';

const fs = require('fs');
const path = require('path');
const [root, operation, id, value] = process.argv.slice(2);
const file = path.join(root, 'fake-tracker.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
fs.appendFileSync(path.join(root, 'fake-calls.jsonl'), `${JSON.stringify({ operation, id })}\n`);
let result;
if (operation === 'list') result = { items: Object.values(data) };
else if (operation === 'show') result = data[id] || null;
else if (operation === 'create') {
  data[id] = data[id] || { id, title: value, status: 'open' };
  result = { id };
} else if (operation === 'fail') {
  process.stderr.write('fake refusal');
  process.exit(2);
} else {
  if (operation === 'set') data[id].status = value;
  if (operation === 'close') data[id].status = 'closed';
  result = { id, status: data[id].status };
}
fs.writeFileSync(file, JSON.stringify(data));
process.stdout.write(JSON.stringify(result));
