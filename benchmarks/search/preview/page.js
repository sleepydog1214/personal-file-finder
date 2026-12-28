import {states} from './fixtures.js';

const labels = {dropbox: 'Dropbox', onedrive: 'OneDrive'};
const status = {
  complete: 'Ready', initial: 'Not indexed yet', paging: 'Updating', reset: 'Rebuilding',
  stale: 'Out of date', interrupted: 'Paused · unavailable', disconnected: 'Disconnected',
};
const examples = ['Bowl of fruit', 'Flowers in a backyard', 'My tax return from 2023'];
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function resultCard({ref, provider, name, path, reason, comment, year, otherYear}) {
  const format = name.split('.').at(-1).toUpperCase();
  const kind = format === 'PDF' ? 'document' : format === 'AVI' ? 'movie' : 'image';
  const folder = path.slice(0, path.lastIndexOf('/')) || '/';
  return `<li class="file">
    <span class="icon ${kind}">${escape(format)}</span>
    <div class="detail">
      <h3>${escape(name)}</h3>
      <p class="location">${labels[provider]} <span aria-hidden="true">›</span> ${escape(folder)}</p>
      ${comment ? `<p>${escape(comment)}</p>` : ''}
      ${year ? `<p><strong>Tax year: ${escape(year)}</strong>${otherYear ? ' · Different year than requested' : ''}</p>` : ''}
      <p class="reason">Matched by: ${escape(reason)}</p>
    </div>
    <form method="post" class="actions">
      <input name="ref" type="hidden" value="${escape(ref)}">
      <button name="action" value="open" aria-label="Open ${escape(name)} (simulation)">Open</button>
      <button name="action" value="download" aria-label="Download ${escape(name)} (simulation)">Download</button>
    </form>
  </li>`;
}

export function page({query, phase, result, notice = ''}) {
  const {coverage, ready, hits} = result;
  const partial = ready < coverage.length;
  const onlyAlternatives = hits.length && hits.every(hit => hit.otherYear);
  const summary = !ready ? 'Search unavailable' :
    onlyAlternatives ? 'Other years' : hits.length ? 'Best matches' :
    partial ? 'No matches on ready drives' : 'No matches';
  const hint = !ready ? 'No drives are ready. Try again when indexing finishes.' :
    partial ? 'Results are incomplete. Only ready drives were searched.' :
    hits.length ? '' : 'Try a different description, year or file name.';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(summary)} · Personal File Finder</title>
  <link rel="stylesheet" href="/preview.css">
</head>
<body>
<main>
  <header><div class="brand"><span aria-hidden="true" class="mark"></span> Personal File Finder</div>
    <span class="badge">Offline preview</span></header>
  <h1>Find a file</h1>
  <p class="intro">Try a sample search. Open and Download are simulations.</p>
  <form method="post" role="search">
    <div class="search">
      <input autocomplete="off" type="search" name="query" maxlength="120" required aria-label="File name or description"
        value="${escape(query)}" placeholder="What do you remember?">
      <button class="primary">Search</button>
    </div>
    <div class="examples">${examples.map(q => `<button name="example" formnovalidate value="${q}">${q}</button>`).join('')}</div>
    <div class="sources">
      <ul aria-label="Drive coverage">${coverage.map(({provider, phase}) => `<li>
        <span class="dot ${phase === 'complete' ? 'ready' : ''}" aria-hidden="true"></span>
        ${labels[provider]} <strong>${status[phase]}</strong></li>`).join('')}</ul>
      <label>Simulate OneDrive
        <select name="phase">${states.map(s => `<option value="${s}"${phase === s ? ' selected' : ''}>${status[s]}</option>`).join('')}</select>
      </label>
      <button class="apply" formnovalidate>Apply</button>
    </div>
  </form>
  <section aria-labelledby="results">
    ${notice ? `<p role="status" class="notice">${escape(notice)}</p>` : ''}
    <h2 id="results">${summary}</h2>
    ${hint ? `<p class="${partial ? 'warning' : ''}">${hint}</p>` : ''}
    <ol>${hits.map(resultCard).join('')}</ol>
  </section>
  <footer>Files and descriptions are fictional. No files are transferred.</footer>
</main>
</body>
</html>`;
}
