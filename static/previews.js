// Keep the file-type label if a provider has no thumbnail for this format.
document.addEventListener("error", event => {
  if (event.target.matches?.(".preview img")) event.target.hidden = true;
}, true);
