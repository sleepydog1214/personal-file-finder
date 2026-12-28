// One form submission at a time. The server enforces the deadline too;
// a paused tab or a browser without scripts needs no background task.
function continueSearch() {
  let paused = false, busy = false, timer = null, queued = null;

  function bind() {
    const form = document.getElementById("continue-scan");
    if (!form) return;
    const button = form.querySelector("button");
    const wait = Number(form.dataset.wait);
    form.onsubmit = event => {
      event.preventDefault();
      const control = event.submitter;
      if (control?.name) {
        clearTimeout(timer);
        // A cancel or retry during a slow page takes priority over more paging.
        if (queued) return;
        queued = {name: control.name, value: control.value};
        control.disabled = true;
        control.textContent = "Updating…";
        if (!busy) send(form);
      } else if (paused) {
        paused = false;
        // Ask the server to recheck the deadline, not to override it.
        send(form);
      } else {
        clearTimeout(timer);
        paused = true;
        button.textContent = busy ? "Pausing…" : "Resume search";
        button.disabled = busy;
      }
    };
    if (queued) {
      const {name, value} = queued;
      const pending = document.querySelector(`button[name="${name}"][value="${value}"]`);
      if (pending) return send(form);
      queued = null; // That provider has already finished.
    }
    if (!button) return; // Manual retry or cancel only.
    button.textContent = paused ? "Resume search" : "Pause search";
    if (!paused) {
      if (wait > 0) timer = setTimeout(() => send(form), wait * 1000);
      else return send(form);
    }
  }

  async function send(form) {
    busy = true;
    const body = new FormData(form);
    if (queued) body.append(queued.name, queued.value);
    queued = null;
    try {
      const response = await fetch(form.action, {
        method: "POST", body, headers: {"X-Scan": "page"}
      });
      if (!response.ok) throw new Error();
      const page = new DOMParser().parseFromString(await response.text(), "text/html");
      const next = page.getElementById("video-results");
      if (!next) throw new Error();
      const current = document.getElementById("video-results");
      const focused = current.contains(document.activeElement);
      current.replaceWith(next);
      if (focused) (next.querySelector("#continue-scan button") || next).focus({preventScroll: true});
    } catch {
      form.replaceWith("Search interrupted. Start a new search to retry.");
      return;
    }
    busy = false;
    return bind();
  }

  return bind();
}
continueSearch();
