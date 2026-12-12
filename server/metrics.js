import { fail } from './db.js';

// Visits survive membership deletion. Only opaque IDs, timestamps and outcomes are stored.
export function initMetrics(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trial_visits(
      member_id TEXT PRIMARY KEY, entered_at INTEGER NOT NULL, first_bid_at INTEGER,
      first_round TEXT, settled INTEGER NOT NULL DEFAULT 0,
      first_show_end INTEGER, restarted INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS trial_voice(
      member_id TEXT NOT NULL, peer_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
      status TEXT NOT NULL, route TEXT, PRIMARY KEY(member_id, attempt_id)
    );
  `);
}

export function recordEntry(db, memberId, now) {
  db.prepare('INSERT OR IGNORE INTO trial_visits(member_id, entered_at) VALUES (?,?)').run(memberId, now);
}

export function observeGame(db, roomId, previous, next, actorId, commandType, now) {
  const show = previous.show;
  if (show && show.id !== next.show?.id && now >= show.endsAt) {
    const completed = db.prepare(`UPDATE trial_visits SET first_show_end = ?
      WHERE member_id = ? AND first_show_end IS NULL`);
    for (const [memberId, person] of Object.entries(next.people)) {
      if (person.online !== false) completed.run(show.endsAt, memberId);
    }
  }
  const round = next.dice?.round;
  if (!round) return;
  const oldRound = previous.dice?.round;
  if (round.roundId !== oldRound?.roundId) {
    const started = db.prepare(`UPDATE trial_visits SET first_round = coalesce(first_round, ?),
      restarted = CASE WHEN first_show_end <= ? THEN 1 ELSE restarted END WHERE member_id = ?`);
    for (const player of round.players) {
      if (Object.hasOwn(next.people, player)) started.run(round.roundId, now, player);
    }
  }
  if (commandType === 'dice.bid' && Object.hasOwn(next.people, actorId) && round.publicBids.at(-1)?.actor === actorId) {
    db.prepare('UPDATE trial_visits SET first_bid_at = ? WHERE member_id = ? AND first_bid_at IS NULL').run(
      now,
      actorId
    );
  }
  if (round.phase === 'result' && oldRound?.phase !== 'result') {
    db.prepare('UPDATE trial_visits SET settled = 1 WHERE first_round = ?').run(round.roundId);
  }
}

export function recordVoice(db, roomId, memberId, peerId, attemptId, status, route = null) {
  if (
    typeof peerId !== 'string' ||
    peerId === memberId ||
    typeof attemptId !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(attemptId) ||
    !['started', 'connected', 'failed'].includes(status) ||
    ![null, 'direct', 'relay'].includes(route) ||
    (status !== 'connected' && route !== null)
  ) {
    fail(400, 'INVALID_VOICE_METRIC');
  }
  const { count } = db
    .prepare('SELECT count(*) AS count FROM members WHERE room_id=? AND id IN (?,?)')
    .get(roomId, memberId, peerId);
  if (count !== 2) fail(403, 'NOT_MEMBER');
  // Terminal reports may arrive before start. Retries can only fill a missing selected route.
  db.prepare(
    `INSERT INTO trial_voice(member_id,peer_id,attempt_id,status,route) VALUES(?,?,?,?,?)
    ON CONFLICT(member_id,attempt_id) DO UPDATE SET
      status = CASE WHEN trial_voice.status = 'started' THEN excluded.status ELSE trial_voice.status END,
      route = CASE WHEN trial_voice.status IN ('started','connected') AND excluded.status = 'connected'
        THEN coalesce(trial_voice.route, excluded.route) ELSE trial_voice.route END
    WHERE trial_voice.peer_id = excluded.peer_id`
  ).run(memberId, peerId, attemptId, status, route);
}

function rate(numerator, denominator) {
  return { numerator, denominator, rate: denominator ? numerator / denominator : null };
}

export function readMetrics(db) {
  const visits = db
    .prepare(
      `SELECT count(*) AS visits, count(first_bid_at) AS bidders,
    avg(first_bid_at - entered_at) AS meanMs, count(first_round) AS firstRounds,
    total(settled) AS settled, count(first_show_end) AS shows, total(restarted) AS restarted
    FROM trial_visits`
    )
    .get();
  const voice = db
    .prepare(
      `SELECT count(*) AS attempts, count(CASE WHEN status='connected' THEN 1 END) AS connected,
    count(route) AS knownRoute, count(CASE WHEN route='relay' THEN 1 END) AS relayed FROM trial_voice`
    )
    .get();
  return {
    visits: visits.visits,
    timeToFirstHumanBid: { samples: visits.bidders, meanMs: visits.meanMs },
    firstRoundSettlement: rate(visits.settled, visits.firstRounds),
    roundAfterFirstCompletedShow: rate(visits.restarted, visits.shows),
    peerVoiceConnection: rate(voice.connected, voice.attempts),
    selectedRelayAmongKnownRoutes: rate(voice.relayed, voice.knownRoute),
    connectedWithUnknownRoute: voice.connected - voice.knownRoute
  };
}
