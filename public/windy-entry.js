const hash = new URLSearchParams(location.hash.slice(1));
if (hash.has("login") || hash.has("forecast")) {
  // Previously issued account and forecast links include tokens in the fragment.
  location.replace("/index.html" + location.hash);
} else {
  location.replace("https://www.windy.com/plugin/aer-surf");
}
