// The host owns credentials. Keep only revision IDs in UI state and never
// pass an effective credential to preference serializers or telemetry.
const labels = { personal: "Personal override", administrator: "Administrator", shared: "Shared desktop" };
export const priority = ["personal", "administrator", "shared"];
export const source = (entries, skip) => priority.find((k) => k !== skip && entries[k]?.revision);
export const post = (body) => ({
  method: "POST",
  cache: "no-store",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
export async function exchange(url, body) {
  const response = await fetch(url, post(body));
  if (!response.ok) throw Error("Credential request failed");
  return response.json();
}

let request,
  localAction,
  profile,
  first = true;
const listeners = new Set();
const changed = () => {
  for (const fn of listeners) fn();
};
export function connectIon(handler, id, local) {
  request = handler;
  // The host scopes the prompt to its current user and product.
  if (profile !== id) first = true;
  profile = id;
  localAction = local;
}
export async function effectiveToken() {
  const entries = await request({ action: "status" });
  const scope = source(entries);
  if (!scope) return "";
  const revision = entries[scope].revision;
  const result = await request({ action: "resolve", scope, revision });
  if (!result[scope]?.token || result[scope].revision !== revision) throw Error("Credential changed");
  return result[scope].token;
}

export function watchIon(refresh, signal) {
  let last, pending;
  async function check() {
    if (pending || signal.aborted) return;
    const current = (pending = {});
    let key;
    try {
      const entries = await request({ action: "status" });
      const active = source(entries);
      key = active ? active + entries[active].revision : "none";
    } catch {
      key = "unavailable";
    }
    if (signal.aborted || pending !== current) return;
    pending = undefined;
    const previous = last;
    last = key;
    if (previous && previous !== key) refresh();
  }
  function reload() {
    // A local edit refreshes immediately. Discard any pre-edit status read
    // and record the new revision so the next focus or poll won't retry it.
    last = pending = undefined;
    void check();
    refresh();
  }
  listeners.add(reload);
  void check();
  const timer = setInterval(check, 15000);
  window.addEventListener("focus", check);
  signal.addEventListener(
    "abort",
    () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      listeners.delete(reload);
    },
    { once: true },
  );
}

function panel(tag) {
  document.getElementById(tag)?.remove();
  const box = document.createElement(tag === "ion-settings" ? "dialog" : "aside");
  box.id = tag;
  box.style.cssText =
    "color-scheme:dark;position:fixed;inset:52px 14px auto auto;margin:0;z-index:2147483647;max-width:min(380px,90vw);max-height:80vh;overflow:auto;box-sizing:border-box;border:1px solid #667587;border-radius:9px;padding:14px;background:#142334;color:#f3f7fd;box-shadow:0 4px 22px #0005;font:14px/1.5 system-ui;white-space:normal;pointer-events:auto;text-align:left";
  box.setAttribute("aria-label", "Cesium ion");
  document.body.append(box);
  return box;
}
function button(box, text, run) {
  const b = document.createElement("button");
  b.type = "button";
  b.style.cssText =
    "margin:8px 5px 0 0;padding:5px 9px;height:auto;color:white;background:#275480;border:1px solid #7297bc;border-radius:5px;font:inherit;cursor:pointer";
  b.textContent = text;
  b.onclick = run;
  box.append(b);
  return b;
}
export function notice(message, retry = changed, local = localAction) {
  const box = panel("ion-notice");
  box.setAttribute("role", "status");
  box.textContent = message;
  box.append(document.createElement("br"));
  const close = () => box.remove();
  button(box, "Configure token", () => {
    close();
    void openIon();
  });
  if (retry)
    button(box, "Retry", () => {
      close();
      retry();
    });
  if (local)
    button(box, "Use local data", () => {
      close();
      local();
    });
  button(box, retry ? "Dismiss" : "Continue with Open Earth", close);
}
export async function promptIon(explicit = false, local = localAction, signal) {
  let seen = !first;
  first = false;
  try {
    const claim = await request({ action: "prompt" });
    seen ||= !claim.first;
  } catch {
    /* Session-only in restricted browsers. */
  }
  if (!signal?.aborted && (explicit || !seen))
    notice("Open Earth is active. Configure a Cesium ion token for licensed layers.", null, local);
}

export async function openIon(adminRequest) {
  const send = adminRequest || request;
  const box = panel("ion-settings");
  box.onclose = () => box.remove();
  box.showModal();
  box.textContent = "Reading credential status…";
  const problem = () => {
    box.textContent =
      "Credential unavailable or changed. Check server permissions or unlock your OS credential store, then reopen settings.";
    button(box, "Close", () => box.close());
  };
  try {
    const entries = await send({ action: "status" });
    const choices = adminRequest ? ["administrator"] : ["shared", "personal"].filter((k) => entries[k]);
    if (!choices.length) throw Error();
    const render = (scope) => {
      box.replaceChildren();
      const current = source(entries);
      const revision = entries[scope].revision;
      const after = source(entries, scope);
      const title = document.createElement("strong");
      title.textContent = "Cesium ion · " + (labels[current] || "No token");
      box.append(title, document.createElement("br"));
      for (const key of choices) {
        const b = button(box, labels[key], () => render(key));
        b.setAttribute("aria-pressed", String(key === scope));
        if (key === scope) b.style.background = "#137463";
      }
      const p = document.createElement("p");
      p.textContent =
        labels[scope] +
        (revision ? " is configured. " : " is empty. ") +
        {
          shared: "Changes affect all Impleo apps for this OS user.",
          administrator: "Authorized viewers can read and use this token and consume your quota.",
          personal:
            entries.shared && !entries.administrator
              ? "Applies to this application only."
              : "Overrides the server default for this profile.",
        }[scope] +
        " Use a dedicated, read-only public token.";
      box.append(p);
      const input = document.createElement("input");
      input.type = "password";
      input.spellcheck = false;
      const paste = ({ detail }) => {
        if (detail?.type === "paste" && document.activeElement === input) {
          input.setRangeText(detail.text.trim(), input.selectionStart, input.selectionEnd, "end");
          input.oninput();
        }
      };
      window.addEventListener("stview-native-event", paste);
      box.addEventListener("close", () => window.removeEventListener("stview-native-event", paste), {
        once: true,
      });
      input.autocomplete = "new-password";
      input.placeholder = "New Cesium ion access token";
      input.setAttribute("aria-label", input.placeholder);
      input.style.cssText = "box-sizing:border-box;width:100%;padding:7px;margin-bottom:8px";
      const label = document.createElement("label");
      const check = document.createElement("input");
      check.type = "checkbox";
      label.append(
        check,
        " I have permission to use Bing Aerial and the selected ion services for this deployment.",
      );
      box.append(input, label, document.createElement("br"));
      async function apply(action) {
        const q = { action, scope, revision };
        if (action === "save") q.token = input.value.trim();
        box.textContent = "Updating…";
        try {
          await send(q);
          box.close();
          document.getElementById("ion-notice")?.remove();
          if (!adminRequest) changed();
        } catch {
          problem();
        }
      }
      const save = button(box, revision ? "Replace token" : "Save token", () => void apply("save"));
      save.disabled = true;
      check.onchange = input.oninput = () => {
        save.disabled = !check.checked || !/^\S{1,8192}$/.test(input.value.trim());
        save.style.opacity = save.disabled ? ".55" : "1";
      };
      input.oninput();
      if (revision)
        button(box, "Remove token", () => {
          box.textContent =
            "Remove " +
            labels[scope] +
            "? " +
            (adminRequest
              ? "Viewers will use their own credentials or free data."
              : "Active source after removal will be " +
                (labels[after] || "Open Earth or local data") +
                (scope === "shared" ? ". This affects all Impleo desktop apps." : "."));
          button(box, "Confirm removal", () => void apply("remove"));
          button(box, "Cancel", () => render(scope));
        });
      button(box, "Cancel", () => box.close());
    };
    render(choices.includes(source(entries)) ? source(entries) : choices[0]);
  } catch {
    problem();
  }
}
