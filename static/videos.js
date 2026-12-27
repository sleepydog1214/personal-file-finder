// Follow the server's next-page form while this page remains open. Without
// JavaScript, the same CSRF-protected form lets the owner advance manually.
async function continueSearch() {
  let running = true;
  while (running) {
    const form = document.getElementById("continue-scan");
    if (!form) return;
    const button = form.querySelector("button");
    button.textContent = "Pause search";
    form.onsubmit = event => {
      event.preventDefault();
      running = false;
      button.textContent = "Pausing…";
      button.disabled = true;
    };
    try {
      const response = await fetch(form.action, {
        method: "POST", body: new FormData(form), headers: {"X-Scan": "page"}
      });
      if (!response.ok) throw new Error();
      const page = new DOMParser().parseFromString(await response.text(), "text/html");
      const next = page.getElementById("video-results");
      if (!next) throw new Error();
      document.getElementById("video-results").replaceWith(next);
      if (!running && next.querySelector("form")) {
        next.querySelector("form").onsubmit = event => {
          event.preventDefault();
          continueSearch();
        };
        next.querySelector("button").textContent = "Resume search";
      }
    } catch {
      form.replaceWith("Search interrupted. Start a new search to retry.");
      return;
    }
  }
}
continueSearch();
