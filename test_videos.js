// Exercise the progressive form client without a browser, network or credentials.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

async function scenario(pause, fail) {
  let current, calls = 0, error = "";
  const form = () => {
    const button = {};
    return {action: "/videos", querySelector: () => button, replaceWith: msg => { error = msg; }};
  };
  current = form();
  const document = {getElementById: id => id === "continue-scan" ? current :
    {replaceWith: section => { current = section.querySelector("form"); }}};
  class DOMParser {
    parseFromString() {
      const next = calls === 3 ? null : form();
      return {getElementById: id => id === "video-results" && {
        querySelector: selector => selector === "form" ? next : next.querySelector("button")
      }};
    }
  }
  async function fetch(url, options) {
    assert.equal(url, "/videos");
    assert.equal(options.method, "POST");
    assert.equal(options.headers["X-Scan"], "page");
    ++calls;
    if (pause && calls === 1) current.onsubmit({preventDefault() {}});
    return {ok: !fail, text: async () => ""};
  }
  await vm.runInNewContext(fs.readFileSync("static/videos.js", "utf8"),
                           {document, fetch, DOMParser, FormData: class {}});
  if (fail) {
    assert.match(error, /interrupted/);
    assert.equal(calls, 1);
    return;
  }
  if (pause) {
    assert.equal(calls, 1);
    assert.equal(current.querySelector("button").textContent, "Resume search");
    current.onsubmit({preventDefault() {}});
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(calls, 3);
  assert.equal(current, null);
  assert.equal(error, "");
}

(async () => {
  await scenario(false, false);
  await scenario(true, false);
  await scenario(false, true);
  console.log("Automatic paging, pause/resume and interruption passed (synthetic DOM).");
})().catch(error => { console.error(error); process.exitCode = 1; });
