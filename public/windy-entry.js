const hash = new URLSearchParams(location.hash.slice(1));
if (hash.has("login") || hash.has("forecast")) {
  // Previously issued links carry their tokens in the fragment.
  location.replace("/index.html" + location.hash);
} else {
  const open = document.querySelector("#open-windy");
  const preference = "aer.open-windy.v1";
  const setup = new URLSearchParams(location.search).has("setup");
  let previouslyOpened = false;
  try { previouslyOpened = localStorage.getItem(preference) === "true"; }
  catch { /* Installation instructions remain available without browser storage. */ }
  if (!setup && previouslyOpened) location.replace(open.href);
  open.addEventListener("click", () => {
    try { localStorage.setItem(preference, "true"); }
    catch { /* The link still opens Windy. */ }
  });
  const input = document.querySelector("#plugin-url");
  const copy = document.querySelector("#copy-url");
  const status = document.querySelector("#copy-status");
  copy.hidden = false;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = "URL copied.";
    } catch {
      input.select();
      status.textContent = "Copy the selected URL.";
    }
  });
}
