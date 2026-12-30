'use strict';

/**
 * A gate step's TMPDIR is `<scratch HOME>/tmp`. Tools that bind a Unix socket below TMPDIR (kata's daemon:
 * `$TMPDIR/kata-<uid>/<12 hex>/daemon.sock`) fail on macOS with "bind: invalid argument" when that path is longer than 103
 * characters, which is what made every real-kata test fail in the local gate while hosted CI (Linux, short /tmp) passed.
 */

const path = require('path');
const { SCRATCH_HOME_PREFIX } = require('../lib/local-ci-runner');

const MAC_SOCKET_PATH_MAX = 103; // sun_path is 104 bytes including the terminating NUL
const MAC_TMPDIR = '/var/folders/_9/pvt46w153qd3zk4gcrrplcxc0000gp/T'; // what os.tmpdir() returns on macOS
const MKDTEMP_SUFFIX = 'UfkJRf'; // fs.mkdtempSync appends six characters
const WORST_CASE_UID = '99999';

function kataSocketPath(prefix) {
  return path.join(MAC_TMPDIR, prefix + MKDTEMP_SUFFIX, 'tmp', `kata-${WORST_CASE_UID}`, '094438285c4e', 'daemon.sock');
}

describe('the gate scratch HOME leaves room for a Unix socket under TMPDIR', () => {
  it('keeps kata\'s daemon socket within the macOS limit', () => {
    expect(kataSocketPath(SCRATCH_HOME_PREFIX).length).toBeLessThanOrEqual(MAC_SOCKET_PATH_MAX);
  });

  it('would have failed with the prefix this replaced', () => {
    expect(kataSocketPath('local-ci-home-').length).toBeGreaterThan(MAC_SOCKET_PATH_MAX);
  });
});
