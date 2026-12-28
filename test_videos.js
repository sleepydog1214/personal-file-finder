// Exercise the actual progressive client with deterministic timers and no browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function harness(steps) {
  let current, timer = null, error = "";
  const requests = [];
  function section(wait) {
    const button = wait === null ? null : {};
    const form = wait === "done" ? null : {
      action: "/videos", dataset: wait === null ? {} : {wait: String(wait)},
      querySelector: () => button, replaceWith: msg => { error = msg; }
    };
    return {form, button, contains: () => false, replaceWith: next => { current = next; }};
  }
  current = section(steps.shift());
  const document = {
    getElementById: id => id === "continue-scan" ? current.form : current,
    querySelector: () => ({})
  };
  class DOMParser {
    parseFromString() {
      const next = section(steps.shift());
      return {getElementById: id => id === "video-results" && next};
    }
  }
  class FormData extends Map { constructor() { super(); } append(name, value) { this.set(name, value); } }
  async function fetch(url, options) {
    assert.equal(url, "/videos");
    assert.equal(options.method, "POST");
    assert.equal(options.headers["X-Scan"], "page");
    requests.push([...options.body]);
    return {ok: steps[0] !== "error", text: async () => ""};
  }
  function setTimeout(callback, ms) {
    assert.ok(!timer);
    return timer = {callback, ms};
  }
  function clearTimeout(handle) {
    if (handle === timer) timer = null;
  }
  const started = vm.runInNewContext(fs.readFileSync("static/videos.js", "utf8"),
    {document, fetch, DOMParser, FormData, setTimeout, clearTimeout});
  return {
    started, requests, get current() { return current; }, get error() { return error; },
    get timer() { return timer; },
    submit(name, value) {
      current.form.onsubmit({preventDefault() {}, submitter: name ? {name, value} : current.button});
    },
    fire() { const pending = timer; timer = null; return pending.callback(); }
  };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  const basic = harness([0, 0, 0, "done"]);
  await basic.started;
  assert.equal(basic.requests.length, 3);
  assert.equal(basic.current.form, null);
  const paused = harness([0, 0, 0, "done"]);
  paused.submit();
  await paused.started;
  assert.equal(paused.requests.length, 1);
  assert.equal(paused.current.button.textContent, "Resume search");
  paused.submit();
  await settle();
  assert.equal(paused.requests.length, 3);

  const failed = harness([0, "error"]);
  await failed.started;
  assert.match(failed.error, /interrupted/);
  assert.equal(failed.requests.length, 1);

  const waiting = harness([12, 5, "done"]);
  assert.equal(waiting.timer.ms, 12000);
  assert.equal(waiting.requests.length, 0);
  waiting.submit();
  assert.equal(waiting.timer, null);
  waiting.submit();
  await settle();
  assert.equal(waiting.timer.ms, 5000);
  await waiting.fire();
  assert.equal(waiting.requests.length, 2);

  const cancelled = harness([30, "done"]);
  cancelled.submit("cancel", "dropbox");
  await settle();
  assert.equal(cancelled.timer, null);
  assert.deepEqual(cancelled.requests, [[["cancel", "dropbox"]]]);

  const slow = harness([0, 0, "done"]);
  slow.submit("cancel", "onedrive");
  assert.equal(slow.requests.length, 1);
  await slow.started;
  assert.deepEqual(slow.requests, [[], [["cancel", "onedrive"]]]);

  const manual = harness([null, "done"]);
  assert.equal(manual.requests.length, 0);
  assert.equal(manual.timer, null);
  manual.submit("retry", "dropbox");
  await settle();
  assert.deepEqual(manual.requests, [[["retry", "dropbox"]]]);
  console.log("Paging, pause/resume, interruption, cooldown, cancellation and manual retry passed (synthetic DOM).");
})().catch(error => { console.error(error); process.exitCode = 1; });
