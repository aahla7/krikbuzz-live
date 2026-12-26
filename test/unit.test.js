// Unit tests for the pure rules: buckets, scoring, the open over, and the innings highlights.
// Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Use a separate database file, so these tests never touch the real one
process.env.DB_FILE = path.join(__dirname, 'unit.sqlite');

const { upcomingFor, pointsFor, bucketFor } = require('../predictions');
const { factHighlights, numbersIn } = require('../innings');

test('bucketFor puts runs into the right bucket', () => {
  assert.equal(bucketFor(0), '0-5');
  assert.equal(bucketFor(5), '0-5');
  assert.equal(bucketFor(6), '6-10');
  assert.equal(bucketFor(10), '6-10');
  assert.equal(bucketFor(11), '11+');
  assert.equal(bucketFor(25), '11+');
});

test('pointsFor gives 10 for the right bucket, 3 for the neighbour, 0 otherwise', () => {
  assert.equal(pointsFor('6-10', '6-10'), 10);
  assert.equal(pointsFor('6-10', '0-5'), 3);
  assert.equal(pointsFor('6-10', '11+'), 3);
  assert.equal(pointsFor('0-5', '11+'), 0);
  assert.equal(pointsFor('11+', '0-5'), 0);
});

test('upcomingFor opens the next over, and rolls into the next innings', () => {
  const cases = [
    // [legal balls bowled, expected innings, expected over]
    [0, 1, 1],     // match start: over 1 is open
    [5, 1, 2],     // over 1 is underway: over 2 is open
    [6, 1, 2],     // over 1 just finished: over 2 is open
    [11, 1, 3],    // over 2 is underway
    [12, 1, 3],    // over 2 just finished
    [119, 2, 1],   // last ball of innings 1 is pending: innings 2 over 1 is open
    [120, 2, 1],   // innings 1 finished
    [121, 2, 2],   // innings 2 has bowled one ball, over 2 is open
  ];
  for (const [balls, innings, over] of cases) {
    assert.deepEqual(upcomingFor(balls), { innings, over }, `after ${balls} legal balls`);
  }
});

test('factHighlights gives three lines built from the facts', () => {
  const lines = factHighlights({
    innings: 1,
    runs: 205,
    wickets: 6,
    fours: 12,
    sixes: 15,
    topScorer: { name: 'Dev', runs: 71, balls: 49 },
    bestOver: { over: 9, runs: 15, wickets: 0 },
  });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /Dev.*71 runs.*49 balls/);
  assert.match(lines[1], /Over 9.*15 runs/);
  assert.doesNotMatch(lines[1], /wicket/);
  assert.match(lines[2], /12 fours, 15 sixes and 6 wickets/);
});

test('factHighlights uses the singular for one wicket, and skips a missing top scorer', () => {
  const lines = factHighlights({
    innings: 2,
    runs: 90,
    wickets: 1,
    fours: 4,
    sixes: 0,
    topScorer: null,
    bestOver: { over: 3, runs: 12, wickets: 1 },
  });
  assert.equal(lines.length, 2);
  assert.match(lines[0], /1 wicket\./);
  assert.match(lines[1], /4 fours, 0 sixes and 1 wicket\./);
});

test('numbersIn finds only the digits in a line, which the AI check compares against the facts', () => {
  assert.deepEqual(numbersIn('Dev has 71 runs off 49 balls'), ['71', '49']);
  assert.deepEqual(numbersIn('no numbers here'), []);
});
