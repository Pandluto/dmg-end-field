import assert from 'node:assert/strict';
import { getOfficialDataUpdate } from './officialDataUpdate';

const oldData = '20261128.201655.fe9e6456';
const latestData = '20261128.223731.73d89244';
const stableRelease = '20261128.223731.acea22ef8bb2';
const notes = '四名新干员 Buff 按老干员格式重做。';

assert.deepEqual(getOfficialDataUpdate(oldData, latestData, stableRelease, notes), {
  currentVersion: oldData, latestVersion: latestData, releaseVersion: stableRelease, notes,
});
assert.equal(getOfficialDataUpdate('', latestData, stableRelease), null);
assert.equal(getOfficialDataUpdate('custom-backup', latestData, stableRelease), null);
assert.equal(getOfficialDataUpdate(latestData, latestData, stableRelease), null);
assert.equal(getOfficialDataUpdate('20261128.220312.73d89244', latestData, stableRelease), null);
assert.equal(getOfficialDataUpdate(latestData, oldData, '20261128.201655.2367e77c7c6c'), null);
assert.equal(getOfficialDataUpdate(oldData, 'invalid', stableRelease), null);
