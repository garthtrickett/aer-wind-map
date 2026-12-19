const code = new URLSearchParams(location.hash.slice(1)).get("login");
history.replaceState(null, "", location.pathname);
const field = document.querySelector("#code");
const button = document.querySelector("#copy");
const status = document.querySelector("#status");
if (code && /^[A-Za-z0-9_-]{43}$/.test(code)) {
  field.value = code;
  button.disabled = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code);
      status.textContent = "Code copied.";
    } catch {
      field.select();
      status.textContent = "Copy the selected code.";
    }
  });
} else {
  status.textContent = "Request a new code from the AER plugin in Windy.";
}
