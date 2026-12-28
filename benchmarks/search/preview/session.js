// A single, short-lived result set. No provider reads, file bytes or links.
import {randomUUID} from 'node:crypto';
import {sourceKey} from '../providers.js';
import {find} from '../sync.js';

function reason(hit) {
  const reasons = [];
  if (hit.location_hit) reasons.push('Name or folder');
  if (hit.description_hit) reasons.push('Description or tags');
  return reasons.join(' + ') || 'Similar concepts (mock)';
}

// The fixture host, never the form, supplies grants and the stale set.
export function createSession(db, handles, stale = new Set(), clock = Date.now) {
  const tickets = new Map();
  return {
    forget(grant) {
      for (const [ref, ticket] of tickets) {
        if (ticket.grant === grant) tickets.delete(ref);
      }
    },

    async search(query) {
      tickets.clear();
      const {coverage, rows} = await find(db, handles, query, 'hybrid', stale);
      const ready = coverage.filter(c => c.phase === 'complete').length;
      const requestedYear = query.match(/\b(?:19|20)\d{2}\b/)?.[0];
      const hits = rows.map(hit => {
        const ref = randomUUID();
        const handle = handles[hit.sourceIndex];
        tickets.set(ref, {source: sourceKey(handle), grant: handle.grant, id: hit.id,
          revision: hit.revision, path: hit.path, expires: clock() + 5 * 60_000});
        const year = hit.evidence?.year;
        const otherYear = Boolean(year && requestedYear && String(year) !== requestedYear);
        return {ref, otherYear, name: hit.name, provider: hit.provider, path: hit.path, reason: reason(hit),
          comment: hit.evidence?.comment, year};
      });
      return {coverage, ready, hits};
    },

    async act(ref, action) {
      const ticket = tickets.get(ref);
      tickets.delete(ref);
      if (!ticket || !['open', 'download'].includes(action) || ticket.expires <= clock()
          || stale.has(ticket.grant)
          || !handles.some(h => h.grant === ticket.grant && sourceKey(h) === ticket.source)) return false;
      // A rename can keep the same revision. Check location too. Only files
      // admitted by the current exclusion policy have a searchable row.
      const {rows} = await db.query(`SELECT 1 FROM searchable s JOIN nodes n USING(source, remote_id)
        WHERE s.source=$1 AND s.grant_id=$2 AND s.remote_id=$3 AND s.revision=$4
          AND n.entry->>'path'=$5 AND NOT (n.entry->>'folder')::boolean`,
      [ticket.source, ticket.grant, ticket.id, ticket.revision, ticket.path]);
      return rows.length === 1;
    },
  };
}
