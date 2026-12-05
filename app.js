/* Control Duty Report - all processing runs on the phone. No server. */
(function () {
  "use strict";
  const CFG = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);

  // ---------------- Storage (IndexedDB, autosave) ----------------
  const DB_NAME = "night-duty-report", STORE = "kv", KEY = "draft", BACKUP = "previous";
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function dbGet(k) {
    const db = await idb();
    return new Promise((res, rej) => {
      const q = db.transaction(STORE).objectStore(STORE).get(k);
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
  }
  async function dbPut(k, v) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } }
  };

  // ---------------- State ----------------
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  function todayISO() {
    const d = new Date();
    if (d.getHours() < 8) d.setDate(d.getDate() - 1); // after midnight still counts as the night it started
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  // Profile: set once on first open, saved on this phone. Pre-fills Duty Officer on every new report.
  const getProfile = () => ls.get("ndr-profile", null);
  function profileName() {
    const p = getProfile();
    if (!p || !p.name) return ls.get("ndr-officer", "");
    return p.designation ? `${p.name} (${p.designation})` : p.name;
  }
  function blankReport() {
    return { officer: profileName(), date: todayISO(), team: "", findings: [], changedAt: 0, exportedAt: 0 };
  }
  let state = blankReport();

  let saveTimer = null;
  // Text typing is debounced; structural changes (add/edit/delete) save immediately.
  function save(immediate) {
    state.changedAt = Date.now();
    persist(immediate);
  }
  function persist(immediate) {
    clearTimeout(saveTimer);
    $("saveStatus").textContent = "Saving...";
    saveTimer = setTimeout(async () => {
      try {
        await dbPut(KEY, state);
        ls.set("ndr-officer", state.officer); // remember name for next report
        $("saveStatus").textContent = "Auto-saved " + new Date().toLocaleTimeString();
      } catch (e) {
        $("saveStatus").textContent = "Save failed: " + e.message;
      }
    }, immediate ? 0 : 300);
  }

  // ---------------- UI helpers ----------------
  function toast(msg, ms = 2500) {
    const t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), ms);
  }
  const busy = (on, msg) => { $("busy").textContent = msg || "Working..."; $("busy").classList.toggle("hidden", !on); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 60);
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  // Own confirm dialog (browser confirm() is easy to tap through and blocked in some viewers).
  // phrase: the user must type this word before the OK button works.
  function ask({ title, message, ok = "OK", danger = false, phrase = "" }) {
    return new Promise((resolve) => {
      const d = $("askDialog");
      $("askTitle").textContent = title; $("askMsg").innerHTML = message;
      $("askOk").textContent = ok; $("askOk").className = danger ? "btn-danger-solid" : "btn-primary";
      $("askPhraseWrap").classList.toggle("hidden", !phrase);
      $("askPhraseWord").textContent = phrase; $("askPhrase").value = "";
      $("askOk").disabled = !!phrase;
      $("askPhrase").oninput = () => { $("askOk").disabled = $("askPhrase").value.trim().toUpperCase() !== phrase; };
      const done = (v) => { d.close(); resolve(v); };
      $("askOk").onclick = () => done(true);
      $("askCancel").onclick = () => done(false);
      d.oncancel = (e) => { e.preventDefault(); done(false); };
      d.showModal();
      if (phrase) $("askPhrase").focus();
    });
  }

  // ---------------- Buildings: built-in (config.js) + user's own (saved on phone) ----------------
  // custom = {
  //   buildings: [{name, floors}]          buildings added by the user
  //   extraFloors: {builtInName: [floor]}  floors the user added to built-in buildings
  //   hiddenB: [builtInName]               built-in buildings the user removed (restorable)
  //   hiddenF: {builtInName: [floor]}      built-in floors the user removed (restorable)
  //   removed: [{name, floors}]            user-added buildings that were removed (restorable)
  // }
  let custom = Object.assign({ buildings: [], extraFloors: {}, hiddenB: [], hiddenF: {}, removed: [] }, ls.get("ndr-custom", {}));
  if (custom.hideBuiltIn) { custom.hiddenB = CFG.buildings.map((b) => b.name); delete custom.hideBuiltIn; } // old setting
  const saveCustom = () => ls.set("ndr-custom", custom);
  const isBuiltIn = (name) => CFG.buildings.some((b) => b.name === name);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  function allBuildings() {
    const out = [];
    for (const b of CFG.buildings) {
      if (custom.hiddenB.includes(b.name)) continue;
      const hid = custom.hiddenF[b.name] || [];
      out.push({ name: b.name, builtIn: true,
        floors: [...b.floors.filter((f) => !hid.includes(f)), ...(custom.extraFloors[b.name] || [])] });
    }
    for (const b of custom.buildings) out.push({ name: b.name, builtIn: false, floors: [...b.floors] });
    return out.sort(byName);
  }
  function removedBuildings() {
    return [...custom.hiddenB.map((n) => ({ name: n, builtIn: true })), ...custom.removed.map((b) => ({ name: b.name, builtIn: false }))].sort(byName);
  }
  const findB = (name) => allBuildings().find((b) => b.name === name);
  const bIndex = (name) => { const i = allBuildings().findIndex((b) => b.name === name); return i < 0 ? 999 : i; };
  function fIndex(bName, floor) {
    const b = findB(bName); const i = b ? b.floors.indexOf(floor) : -1; return i < 0 ? 999 : i;
  }
  function sortedFindings() {
    return state.findings
      .map((f, i) => ({ f, i }))
      .sort((a, b) => bIndex(a.f.building) - bIndex(b.f.building) ||
        a.f.building.localeCompare(b.f.building) ||
        fIndex(a.f.building, a.f.floor) - fIndex(b.f.building, b.f.floor) || a.i - b.i)
      .map((x) => x.f);
  }
  function restoreBuilding(name) {
    if (custom.hiddenB.includes(name)) custom.hiddenB = custom.hiddenB.filter((n) => n !== name);
    else {
      const r = custom.removed.find((b) => b.name === name); if (!r) return;
      custom.removed = custom.removed.filter((b) => b !== r); custom.buildings.push(r);
    }
    saveCustom();
  }
  function addBuilding(name) {
    name = clean(name);
    if (!name) return "Enter a building name.";
    if (allBuildings().some((b) => same(b.name, name))) return "This building already exists.";
    const gone = removedBuildings().find((b) => same(b.name, name)); // typed a removed name: bring it back
    if (gone) { restoreBuilding(gone.name); return null; }
    custom.buildings.push({ name, floors: [] }); saveCustom(); return null;
  }
  function addFloor(bName, floor) {
    floor = clean(floor);
    if (!floor) return "Enter a floor / area name.";
    const b = findB(bName); if (!b) return "Select a building first.";
    if (b.floors.some((f) => same(f, floor))) return "This floor already exists in " + bName + ".";
    if (isBuiltIn(bName)) {
      const hid = custom.hiddenF[bName] || [], h = hid.find((f) => same(f, floor));
      if (h) custom.hiddenF[bName] = hid.filter((f) => f !== h); // bring back a removed built-in floor
      else (custom.extraFloors[bName] = custom.extraFloors[bName] || []).push(floor);
    } else custom.buildings.find((x) => x.name === bName).floors.push(floor);
    saveCustom(); return null;
  }
  function removeFloor(bName, floor) {
    if (isBuiltIn(bName)) {
      const extra = custom.extraFloors[bName] || [];
      if (extra.includes(floor)) custom.extraFloors[bName] = extra.filter((f) => f !== floor);
      else (custom.hiddenF[bName] = custom.hiddenF[bName] || []).push(floor);
    } else { const cb = custom.buildings.find((x) => x.name === bName); cb.floors = cb.floors.filter((f) => f !== floor); }
    saveCustom();
  }
  function removeBuilding(bName) {
    if (isBuiltIn(bName)) custom.hiddenB.push(bName);
    else {
      const cb = custom.buildings.find((x) => x.name === bName);
      custom.buildings = custom.buildings.filter((x) => x !== cb); custom.removed.push(cb);
    }
    saveCustom();
  }

  // ---------------- Render list ----------------
  function render() {
    const list = $("findingList");
    if (!state.findings.length) {
      list.innerHTML = '<div class="empty">No findings yet.<br>Tap <b>+ Add Finding</b> to start.</div>';
    } else {
      let html = "", last = null;
      for (const f of sortedFindings()) {
        if (f.building !== last) { html += `<div class="group-title">${esc(f.building)}</div>`; last = f.building; }
        html += `<div class="card finding" style="margin-bottom:8px">
          <div class="body">
            <div class="floor">${esc(f.floor || "")}</div>
            <div class="text">${esc(f.text)}</div>
            <div class="thumbs">${f.photos.map((p) => `<div class="t"><img src="${p.data}" alt=""></div>`).join("")}</div>
          </div>
          <div class="actions">
            <button class="btn-secondary" data-edit="${f.id}">Edit</button>
            <button class="btn-ghost" data-del="${f.id}">Delete</button>
          </div></div>`;
      }
      list.innerHTML = html;
    }
    const n = state.findings.length;
    $("newBtn").disabled = n === 0 && !state.officer && !state.team;
  }
  $("findingList").addEventListener("click", async (e) => {
    const ed = e.target.closest("[data-edit]"), del = e.target.closest("[data-del]");
    if (ed) openDialog(ed.dataset.edit);
    if (del) {
      const f = state.findings.find((x) => x.id === del.dataset.del);
      const okDel = await ask({ title: "Delete this finding?", danger: true, ok: "Delete",
        message: `<b>${esc(f.building)}${f.floor ? " · " + esc(f.floor) : ""}</b><br>${esc(f.text)}<br>` +
          `${f.photos.length} photo(s) will also be removed.` });
      if (!okDel) return;
      state.findings = state.findings.filter((x) => x.id !== f.id);
      render(); save(true); toast("Finding deleted");
    }
  });

  // ---------------- Header fields ----------------
  for (const k of ["officer", "date", "team"]) {
    $(k).addEventListener("input", () => { state[k] = $(k).value; save(); });
  }
  function fillHeader() { $("officer").value = state.officer; $("date").value = state.date; $("team").value = state.team; }

  // ---------------- Finding dialog ----------------
  const NEW = "__new__";
  let editing = null, editingSnap = "";
  function fillBuildings(sel) {
    const list = allBuildings();
    const extra = sel && !list.some((b) => b.name === sel) ? [{ name: sel }] : []; // keep old/removed names when editing
    $("fBuilding").innerHTML = '<option value="">Select building</option>' +
      [...list, ...extra].map((b) => `<option ${b.name === sel ? "selected" : ""}>${esc(b.name)}</option>`).join("") +
      `<option value="${NEW}">+ Add new building...</option>`;
  }
  function fillFloors(bName, sel) {
    const b = findB(bName);
    const floors = b ? [...b.floors] : [];
    if (sel && !floors.includes(sel)) floors.push(sel);
    const first = !bName ? "Select building first" : floors.length ? "Select floor / area" : "No floor (not required)";
    $("fFloor").innerHTML = `<option value="">${first}</option>` +
      floors.map((f) => `<option ${f === sel ? "selected" : ""}>${esc(f)}</option>`).join("") +
      (bName ? `<option value="${NEW}">+ Add new floor / area...</option>` : "");
    $("fFloor").disabled = !bName;
  }
  const hasFloors = (bName) => { const b = findB(bName); return !!(b && b.floors.length); };
  function showQuick(kind) {
    $("qAdd").classList.remove("hidden"); $("qAdd").dataset.kind = kind;
    $("qLabel").textContent = kind === "b" ? "New building name" : `New floor / area in ${$("fBuilding").value}`;
    $("qInput").value = ""; $("qErr").textContent = ""; $("qInput").focus();
  }
  const hideQuick = () => $("qAdd").classList.add("hidden");
  $("fBuilding").addEventListener("change", () => {
    if ($("fBuilding").value === NEW) { $("fBuilding").value = ""; fillFloors("", ""); return showQuick("b"); }
    hideQuick(); fillFloors($("fBuilding").value, "");
  });
  $("fFloor").addEventListener("change", () => {
    if ($("fFloor").value === NEW) { $("fFloor").value = ""; showQuick("f"); } else hideQuick();
  });
  $("qCancel").addEventListener("click", hideQuick);
  function quickAdd() {
    const v = $("qInput").value;
    if ($("qAdd").dataset.kind === "b") {
      const err = addBuilding(v); if (err) return ($("qErr").textContent = err);
      fillBuildings(clean(v)); fillFloors(clean(v), "");
    } else {
      const bn = $("fBuilding").value, err = addFloor(bn, v); if (err) return ($("qErr").textContent = err);
      fillFloors(bn, clean(v));
    }
    hideQuick(); toast("Added. You can manage it in Buildings & Floors.");
  }
  $("qSave").addEventListener("click", quickAdd);
  $("qInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); quickAdd(); } });

  function renderThumbs() {
    $("fThumbs").innerHTML = editing.photos.map((p, i) =>
      `<div class="t"><img src="${p.data}" alt=""><button type="button" class="x" data-rm="${i}">×</button></div>`).join("");
  }
  $("fThumbs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-rm]"); if (!b) return;
    editing.photos.splice(+b.dataset.rm, 1); renderThumbs();
  });
  const snap = () => JSON.stringify([$("fBuilding").value, $("fFloor").value, $("fText").value.trim(), editing.photos.length]);
  function openDialog(id) {
    const src = id ? state.findings.find((f) => f.id === id) : null;
    const lastB = state.findings.length ? state.findings[state.findings.length - 1].building : "";
    editing = src ? { ...src, photos: [...src.photos] } : { id: null, building: lastB, floor: "", text: "", photos: [] };
    $("fTitle").textContent = src ? "Edit Finding" : "Add Finding";
    fillBuildings(editing.building); fillFloors(editing.building, editing.floor); hideQuick();
    $("fText").value = editing.text; $("fErr").textContent = ""; renderThumbs();
    $("fDialog").showModal(); editingSnap = snap();
  }
  // Closing the form with unsaved text/photos asks first.
  async function cancelDialog() {
    if (snap() !== editingSnap &&
        !(await ask({ title: "Discard this finding?", message: "Text and photos you entered will be lost.",
          ok: "Discard", danger: true }))) return;
    $("fDialog").close();
  }
  $("fDialog").addEventListener("cancel", (e) => { e.preventDefault(); cancelDialog(); });
  $("addBtn").addEventListener("click", () => openDialog(null));
  $("fCancel").addEventListener("click", cancelDialog);
  $("camBtn").addEventListener("click", () => $("camInput").click());
  $("galBtn").addEventListener("click", () => $("galInput").click());
  for (const inp of ["camInput", "galInput"]) {
    $(inp).addEventListener("change", async (e) => {
      const files = [...e.target.files]; e.target.value = "";
      if (!files.length) return;
      $("fErr").textContent = "";
      const failed = [];
      for (let i = 0; i < files.length; i++) {
        busy(true, `Processing photo ${i + 1} of ${files.length}...`);
        try { editing.photos.push(await compress(files[i])); renderThumbs(); }
        catch (err) { failed.push(`${files[i].name || "photo"}: ${err.message}`); }
      }
      busy(false); renderThumbs();
      if (failed.length) $("fErr").textContent = `${failed.length} photo(s) could not be added. ` + failed.join("; ");
    });
  }
  $("fForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    editing.building = $("fBuilding").value; editing.floor = $("fFloor").value; editing.text = $("fText").value.trim();
    if (!editing.building) return ($("fErr").textContent = "Select a building.");
    if (!editing.floor && hasFloors(editing.building)) return ($("fErr").textContent = "Select a floor / area.");
    if (!editing.text) return ($("fErr").textContent = "Write the finding.");
    if (!editing.photos.length &&
        !(await ask({ title: "No photo added", message: "Save this finding without a photo?", ok: "Save anyway" }))) return;
    if (editing.id) {
      const i = state.findings.findIndex((f) => f.id === editing.id); state.findings[i] = editing;
    } else { editing.id = uid(); state.findings.push(editing); }
    $("fDialog").close(); render(); save(true); toast("Finding saved");
  });

  // ---------------- Manage buildings & floors ----------------
  // Every building and floor can be added or removed. Removed buildings go to a "Removed" list
  // and can be restored with one tap. Items used in the current report cannot be removed.
  function renderManage() {
    const usedF = new Set(state.findings.map((f) => f.building + "|" + (f.floor || "")));
    const usedB = new Set(state.findings.map((f) => f.building));
    const rows = allBuildings().map((b) => {
      const chips = b.floors.map((f) => `<span class="chip">${esc(f)}<button class="chip-x" data-dfloor="${esc(f)}"
        data-b="${esc(b.name)}" data-used="${usedF.has(b.name + "|" + f) ? 1 : ""}" aria-label="Remove floor ${esc(f)}">×</button></span>`).join("")
        || '<span class="muted sm">No floors</span>';
      return `<div class="mrow">
        <div class="mhead"><b>${esc(b.name)}</b>
          <button class="btn-ghost sm danger" data-dbuild="${esc(b.name)}" data-used="${usedB.has(b.name) ? 1 : ""}">Remove</button></div>
        <div class="chips">${chips}<button class="chip add" data-afloor="${esc(b.name)}">+ Floor</button></div>
      </div>`;
    }).join("");
    $("mList").innerHTML = rows || '<div class="empty">No buildings in the list. Add one below, or restore removed ones.</div>';
    const gone = removedBuildings();
    $("mRemovedWrap").classList.toggle("hidden", !gone.length);
    $("mRemoved").innerHTML = gone.map((b) => `<div class="rrow"><span>${esc(b.name)}</span>
      <button class="btn-secondary sm" data-restore="${esc(b.name)}">↺ Restore</button></div>`).join("");
    const changed = custom.hiddenB.length || Object.values(custom.hiddenF).some((x) => x.length);
    $("mReset").classList.toggle("hidden", !changed);
    $("mClearAll").classList.toggle("hidden", !allBuildings().some((b) => b.builtIn));
  }
  $("manageBtn").addEventListener("click", () => { renderManage(); $("mErr").textContent = ""; $("mDialog").showModal(); });
  $("mClose").addEventListener("click", () => $("mDialog").close());
  $("mAdd").addEventListener("click", () => {
    const name = $("mName").value, floors = $("mFloors").value.split(",").map(clean).filter(Boolean);
    const err = addBuilding(name); if (err) return ($("mErr").textContent = err);
    const real = findB(clean(name)) ? clean(name) : allBuildings().find((b) => same(b.name, clean(name))).name;
    for (const f of floors) addFloor(real, f);
    $("mName").value = ""; $("mFloors").value = ""; $("mErr").textContent = ""; renderManage(); toast("Building added");
  });
  $("mRemoved").addEventListener("click", (e) => {
    const r = e.target.closest("[data-restore]"); if (!r) return;
    restoreBuilding(r.dataset.restore); renderManage(); toast(r.dataset.restore + " restored");
  });
  $("mReset").addEventListener("click", async () => {
    if (!(await ask({ title: "Restore original list?", ok: "Restore",
      message: "All built-in buildings and floors that you removed will come back. Buildings and floors you added stay." }))) return;
    custom.hiddenB = []; custom.hiddenF = {}; saveCustom(); renderManage(); toast("Original list restored");
  });
  $("mClearAll").addEventListener("click", async () => {
    const used = CFG.buildings.filter((b) => state.findings.some((f) => f.building === b.name)).map((b) => b.name);
    if (used.length) return toast("Some built-in buildings are used in the current report.", 3500);
    if (!(await ask({ title: "Remove all built-in buildings?", ok: "Continue", danger: true,
      message: "Use this if your factory has different buildings. You can bring them back any time with <b>Restore original list</b>." }))) return;
    if (!(await ask({ title: "Confirm", ok: "Remove all", danger: true, phrase: "REMOVE",
      message: "Type the word below to remove all built-in buildings from this phone." }))) return;
    custom.hiddenB = CFG.buildings.map((b) => b.name); saveCustom(); renderManage(); toast("Built-in buildings removed");
  });
  $("mList").addEventListener("click", async (e) => {
    const af = e.target.closest("[data-afloor]"), df = e.target.closest("[data-dfloor]"), db = e.target.closest("[data-dbuild]");
    if (af) {
      const row = af.closest(".mrow");
      if (row.querySelector(".finline")) return row.querySelector(".finline input").focus();
      row.insertAdjacentHTML("beforeend", `<div class="finline"><input type="text" maxlength="60" placeholder="New floor / area name">
        <button class="btn-primary sm">Add</button></div>`);
      const inp = row.querySelector(".finline input"); inp.focus();
      const go = () => { const err = addFloor(af.dataset.afloor, inp.value); if (err) return toast(err); renderManage(); toast("Floor added"); };
      row.querySelector(".finline button").onclick = go;
      inp.onkeydown = (ev) => { if (ev.key === "Enter") go(); };
    }
    if (df) {
      const b = df.dataset.b, f = df.dataset.dfloor;
      if (df.dataset.used) return toast(`"${f}" is used in the current report. Delete or edit that finding first.`, 4000);
      if (!(await ask({ title: "Remove floor?", danger: true, ok: "Remove",
        message: `Remove <b>${esc(f)}</b> from <b>${esc(b)}</b>?<br><span class="muted sm">To bring it back, add the same floor name again.</span>` }))) return;
      removeFloor(b, f); renderManage(); toast("Floor removed");
    }
    if (db) {
      const b = db.dataset.dbuild;
      if (db.dataset.used) return toast(`"${b}" is used in the current report. Delete or edit those findings first.`, 4000);
      const n = findB(b).floors.length;
      // Step 1: confirm. Step 2: type REMOVE. Always restorable from the Removed list.
      if (!(await ask({ title: "Remove building?", danger: true, ok: "Continue",
        message: `<b>${esc(b)}</b> (${n} floor${n === 1 ? "" : "s"}) will be removed from the list.<br>` +
          `<span class="muted sm">It moves to "Removed buildings" and can be restored any time.</span>` }))) return;
      if (!(await ask({ title: "Confirm remove", danger: true, ok: "Remove building", phrase: "REMOVE",
        message: `Type the word below to remove <b>${esc(b)}</b>.` }))) return;
      removeBuilding(b); renderManage(); toast(b + " removed");
    }
  });

  // ---------------- Photo compression ----------------
  // Photos from the gallery can be in formats the browser cannot open directly (e.g. HEIC on
  // Samsung and other Android phones), or very large (50-200 MP). Try the fastest decoder first,
  // then the image element, then convert HEIC to JPEG. Each photo is handled on its own.
  function loadImg(blob) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(blob), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("cannot open image")); };
      img.src = url;
    });
  }
  async function isHeic(file) {
    if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || "")) return true;
    try {
      const head = new TextDecoder("ascii").decode(await file.slice(4, 12).arrayBuffer());
      return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(head);
    } catch (e) { return false; }
  }
  let heicLib = null;
  function loadHeicLib() {
    if (window.heic2any) return Promise.resolve();
    if (!heicLib) heicLib = new Promise((res, rej) => {
      const s = document.createElement("script"); s.src = "vendor/heic2any.min.js?v=0.0.4";
      s.onload = res; s.onerror = () => { heicLib = null; rej(new Error("HEIC converter not available offline")); };
      document.head.appendChild(s);
    });
    return heicLib;
  }
  async function decode(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
      catch (e) { /* not supported for this file or browser */ }
    }
    try { return await loadImg(file); }
    catch (e) { /* fall through */ }
    if (await isHeic(file)) {
      await loadHeicLib();
      const out = await window.heic2any({ blob: file, toType: "image/jpeg", quality: 0.8 });
      return loadImg(Array.isArray(out) ? out[0] : out);
    }
    throw new Error("unsupported photo format" + (file.type ? " (" + file.type + ")" : ""));
  }
  async function compress(file) {
    const img = await decode(file);
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) throw new Error("empty image");
    const s = Math.min(1, CFG.photoMaxSide / Math.max(iw, ih));
    const w = Math.round(iw * s), h = Math.round(ih * s);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    if (img.close) img.close();
    return { data: c.toDataURL("image/jpeg", CFG.photoQuality), w, h };
  }

  // ---------------- Excel generation ----------------
  const colPx = (w) => Math.floor(w * 7 + 5);   // Excel column width (chars) -> px (Calibri 11)
  const PT2PX = 4 / 3;

  function validate() {
    if (!state.officer.trim()) return "Enter Duty Officer name.";
    if (!state.date) return "Select duty date.";
    if (!state.findings.length) return "Add at least one finding.";
    return null;
  }
  function fmtDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  }

  async function buildWorkbook() {
    const per = Math.max(1, CFG.photosPerRow | 0);
    const wb = new ExcelJS.Workbook();
    wb.creator = state.officer; wb.created = new Date();
    const ws = wb.addWorksheet("Report", {
      pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        horizontalCentered: true, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } },
      views: [{ showGridLines: false }]
    });

    // Columns: SL | Building | Floor/Area | Finding | Photo x per
    const photoW = per >= 3 ? 16 : 22;
    const cols = [{ w: 5 }, { w: 13 }, { w: 12 }, { w: 30 }];
    for (let i = 0; i < per; i++) cols.push({ w: photoW });
    ws.columns = cols.map((c) => ({ width: c.w }));
    const lastCol = cols.length;
    const L = (n) => ws.getColumn(n).letter;
    const thin = { style: "thin", color: { argb: "FF9AA5B1" } };
    const box = { top: thin, left: thin, bottom: thin, right: thin };
    const navy = "FF1F4E79";

    let r = 1;
    if (CFG.companyName) {
      ws.mergeCells(r, 1, r, lastCol);
      Object.assign(ws.getCell(r, 1), { value: CFG.companyName,
        font: { bold: true, size: 12 }, alignment: { horizontal: "center" } });
      r++;
    }
    ws.mergeCells(r, 1, r, lastCol);
    Object.assign(ws.getCell(r, 1), { value: CFG.reportTitle,
      font: { bold: true, size: 14, color: { argb: "FFFFFFFF" } },
      fill: { type: "pattern", pattern: "solid", fgColor: { argb: navy } },
      alignment: { horizontal: "center", vertical: "middle" } });
    ws.getRow(r).height = 24; r++;

    const sorted = sortedFindings();
    const nBuildings = new Set(sorted.map((f) => f.building)).size;
    const nPhotos = sorted.reduce((s, f) => s + f.photos.length, 0);
    const info = [
      ["Duty Officer:", state.officer.trim(), "Date:", fmtDate(state.date)],
      ["Accompanied By:", state.team.trim() || "-", "Summary:",
        `${sorted.length} findings, ${nBuildings} buildings`]
    ];
    const split = 4; // label/value pairs: A:B label, C:D value, E label, F.. value
    for (const [l1, v1, l2, v2] of info) {
      ws.mergeCells(r, 1, r, 2); ws.mergeCells(r, 3, r, split);
      ws.getCell(r, 1).value = l1; ws.getCell(r, 3).value = v1;
      ws.getCell(r, split + 1).value = l2;
      if (lastCol > split + 2) ws.mergeCells(r, split + 2, r, lastCol);
      ws.getCell(r, Math.min(split + 2, lastCol)).value = v2;
      for (let c = 1; c <= lastCol; c++) {
        const cell = ws.getCell(r, c); cell.border = box;
        cell.alignment = { vertical: "middle", wrapText: true };
      }
      ws.getCell(r, 1).font = { bold: true }; ws.getCell(r, split + 1).font = { bold: true };
      ws.getRow(r).height = 20; r++;
    }
    r++; // spacer

    // Table header
    const headRow = r;
    const heads = ["SL", "Building", "Floor / Area", "Finding"];
    heads.forEach((h, i) => (ws.getCell(r, i + 1).value = h));
    ws.mergeCells(r, 5, r, lastCol); ws.getCell(r, 5).value = "Photos";
    for (let c = 1; c <= lastCol; c++) {
      Object.assign(ws.getCell(r, c), { border: box, font: { bold: true, color: { argb: "FFFFFFFF" } },
        fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FF2E75B6" } },
        alignment: { horizontal: "center", vertical: "middle" } });
    }
    ws.getRow(r).height = 20; r++;
    ws.pageSetup.printTitlesRow = `${headRow}:${headRow}`;

    // Rows
    const ROW_PT = 82, rowPx = ROW_PT * PT2PX, pad = 4;
    const boxW = colPx(photoW) - pad * 2, boxH = rowPx - pad * 2;
    // Building cell merged over all its findings; Floor cell merged over all findings on the same floor.
    let sl = 0, bStart = null, bName = null, shade = false, flStart = null, flKey = null;
    const closeBuilding = (endRow) => {
      if (bStart !== null && endRow > bStart) ws.mergeCells(bStart, 2, endRow, 2);
    };
    const closeFloor = (endRow) => {
      if (flStart !== null && endRow > flStart) ws.mergeCells(flStart, 3, endRow, 3);
    };
    for (const f of sorted) {
      sl++;
      const nRows = Math.max(1, Math.ceil(f.photos.length / per));
      const r0 = r, r1 = r + nRows - 1;
      const key = f.building + "|" + (f.floor || "");
      if (key !== flKey) {
        closeFloor(r0 - 1); flStart = r0; flKey = key;
        ws.getCell(r0, 3).value = f.floor || "-";
        ws.getCell(r0, 3).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      }
      if (f.building !== bName) { closeBuilding(r0 - 1); bStart = r0; bName = f.building; shade = !shade; }
      for (let rr = r0; rr <= r1; rr++) {
        ws.getRow(rr).height = f.photos.length ? ROW_PT : 32;
        for (let c = 1; c <= lastCol; c++) {
          const cell = ws.getCell(rr, c); cell.border = box;
          if (c <= 3 && shade) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F6FB" } };
        }
      }
      ws.getCell(r0, 1).value = sl;
      ws.getCell(r0, 2).value = f.building;
      ws.getCell(r0, 4).value = f.text;
      if (nRows > 1) { ws.mergeCells(r0, 1, r1, 1); ws.mergeCells(r0, 4, r1, 4); }
      ws.getCell(r0, 1).alignment = { horizontal: "center", vertical: "middle" };
      ws.getCell(r0, 2).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      ws.getCell(r0, 2).font = { bold: true, color: { argb: navy } };
      ws.getCell(r0, 4).alignment = { vertical: "middle", wrapText: true };

      f.photos.forEach((p, i) => {
        const rr = r0 + Math.floor(i / per), cc = 5 + (i % per); // 1-based
        const s = Math.min(boxW / p.w, boxH / p.h);
        const w = p.w * s, h = p.h * s;
        const id = wb.addImage({ base64: p.data, extension: "jpeg" });
        // 0-based anchor with fractional offset to centre the photo inside its cell
        ws.addImage(id, {
          tl: { col: cc - 1 + (colPx(photoW) - w) / 2 / colPx(photoW), row: rr - 1 + (rowPx - h) / 2 / rowPx },
          ext: { width: w, height: h }, editAs: "oneCell"
        });
      });
      r = r1 + 1;
    }
    closeFloor(r - 1); closeBuilding(r - 1);

    r++;
    ws.mergeCells(r, 1, r, lastCol);
    Object.assign(ws.getCell(r, 1), {
      value: `Report created ${new Date().toLocaleString("en-GB")} · Responsible department = building owner`,
      font: { italic: true, size: 9, color: { argb: "FF667085" } } });

    const buf = await wb.xlsx.writeBuffer();
    const safe = state.officer.trim().replace(/[^\w\- ]+/g, "").replace(/\s+/g, "_").slice(0, 30) || "Officer";
    const name = `Control_Duty_Report_${state.date}_${safe}.xlsx`;
    return new File([buf], name, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  async function makeFile() {
    const err = validate();
    if (err) { toast(err, 3000); return null; }
    busy(true, "Generating Excel...");
    try { return await buildWorkbook(); }
    catch (e) { toast("Excel generation failed: " + e.message, 5000); return null; }
    finally { busy(false); }
  }
  // Mark the current report as sent/saved (used to warn before clearing an unsent report)
  function markExported() { state.exportedAt = Date.now(); persist(true); }
  function download(file) {
    markExported();
    const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  // Web apps cannot open WhatsApp or Gmail directly with an attachment, so both buttons open the
  // phone's share menu with the Excel attached; the user taps WhatsApp or the mail app there.
  async function shareFile(file, via) {
    const subject = `Control Duty Report - ${fmtDate(state.date)} - ${state.officer.trim()}`;
    const body = `${subject}\n${state.findings.length} findings. Excel report attached.`;
    if (via === "dl") { download(file); return toast(`Saved: ${file.name}`); }
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      toast(via === "mail" ? "Select Gmail / Outlook / Mail" : "Select WhatsApp", 3000);
      try {
        await navigator.share({ files: [file], title: subject, text: via === "mail" ? body : subject });
        markExported(); return;
      } catch (e) { if (e.name === "AbortError") return; }
    }
    download(file);
    if (via === "mail") {
      location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      toast("File downloaded. Attach it to the email.", 5000);
    } else toast("File downloaded. Attach it in WhatsApp.", 5000);
  }

  // ---------------- Review before sending ----------------
  // Every export goes through a review screen: the officer checks details, findings and photos,
  // can jump back to edit any finding, and only then confirms. The Excel is prepared while the
  // review is open, so the Confirm tap opens the share menu straight away.
  let review = null; // { via, file }
  const VIA = { wa: "Send via WhatsApp", mail: "Send via Email", dl: "Download Excel" };
  async function openReview(via) {
    const err = validate();
    if (err) return toast(err, 3000);
    const file = await makeFile(); if (!file) return;
    review = { via, file };
    const list = sortedFindings(), noPhoto = list.filter((f) => !f.photos.length).length;
    const nPh = list.reduce((a, f) => a + f.photos.length, 0);
    let html = `<div class="rv-head">
      <div><span>Duty Officer</span><b>${esc(state.officer.trim())}</b></div>
      <div><span>Date</span><b>${esc(fmtDate(state.date))}</b></div>
      <div><span>Accompanied By</span><b>${esc(state.team.trim() || "-")}</b></div>
      <div><span>Total</span><b>${list.length} findings, ${nPh} photos</b></div></div>`;
    if (noPhoto) html += `<div class="rv-warn">⚠ ${noPhoto} finding(s) have no photo.</div>`;
    let last = null, n = 0;
    for (const f of list) {
      if (f.building !== last) { html += `<div class="group-title">${esc(f.building)}</div>`; last = f.building; }
      html += `<div class="rv-item"><div class="rv-n">${++n}</div><div class="body">
          <div class="floor">${esc(f.floor || "-")}</div><div class="text">${esc(f.text)}</div>
          <div class="thumbs sm">${f.photos.map((p) => `<div class="t"><img src="${p.data}" alt=""></div>`).join("")}</div></div>
        <button class="btn-secondary sm" data-redit="${f.id}">Edit</button></div>`;
    }
    $("rBody").innerHTML = html;
    $("rOk").textContent = "✓ " + VIA[via];
    $("rOk").className = via === "wa" ? "btn-wa" : "btn-primary";
    $("rDialog").showModal();
  }
  $("rBody").addEventListener("click", (e) => {
    const b = e.target.closest("[data-redit]"); if (!b) return;
    $("rDialog").close(); review = null; openDialog(b.dataset.redit);
    toast("After saving, tap Send again to review.", 3500);
  });
  $("rBack").addEventListener("click", () => { $("rDialog").close(); review = null; });
  $("rOk").addEventListener("click", () => {
    if (!review) return;
    const { file, via } = review; review = null; $("rDialog").close();
    shareFile(file, via); // called directly from the tap, so the share menu is allowed to open
  });
  $("dlBtn").addEventListener("click", () => openReview("dl"));
  $("waBtn").addEventListener("click", () => openReview("wa"));
  $("mailBtn").addEventListener("click", () => openReview("mail"));

  // ---------------- Start new report: 2 steps + backup that can be restored ----------------
  $("newBtn").addEventListener("click", async () => {
    const n = state.findings.length, ph = state.findings.reduce((a, f) => a + f.photos.length, 0);
    const sent = state.exportedAt && state.exportedAt >= state.changedAt;
    if (!(await ask({ title: "Start a new report?", ok: "Continue", danger: true,
      message: `The current report has <b>${n} finding(s)</b> and <b>${ph} photo(s)</b>.<br><br>` +
        (sent ? "It was shared / downloaded after the last change."
              : '<span class="warn">⚠ This report has NOT been shared or downloaded since the last change.</span>') }))) return;
    if (!(await ask({ title: "Confirm clear", ok: "Clear report", danger: true, phrase: "CLEAR",
      message: "Type the word below to clear the screen. The cleared report is kept as a backup " +
        "and can be restored with <b>Restore previous report</b>." }))) return;
    try { await dbPut(BACKUP, state); } catch (e) { /* backup failed; continue */ }
    state = blankReport(); fillHeader(); render(); save(true); await refreshRestore();
    toast("New report started. Previous one saved as backup.", 3500);
  });
  async function refreshRestore() {
    let prev = null; try { prev = await dbGet(BACKUP); } catch (e) { /* no storage */ }
    $("restoreBtn").classList.toggle("hidden", !(prev && prev.findings && prev.findings.length));
    return prev;
  }
  $("restoreBtn").addEventListener("click", async () => {
    const prev = await refreshRestore(); if (!prev) return;
    const msg = `Backup: <b>${esc(prev.officer || "-")}</b>, ${esc(prev.date)}, ${prev.findings.length} finding(s).` +
      (state.findings.length ? `<br><br>The current screen (${state.findings.length} finding(s)) will be swapped into the backup slot.` : "");
    if (!(await ask({ title: "Restore previous report?", message: msg, ok: "Restore" }))) return;
    const cur = state; state = prev;
    try { await dbPut(BACKUP, cur); } catch (e) { /* ignore */ }
    fillHeader(); render(); save(true); await refreshRestore(); toast("Previous report restored");
  });

  // ---------------- Creator credit ----------------
  const CR = CFG.credit || {};
  function creditHtml() {
    const units = (CR.units || []).map((u) => `<span>${esc(u)}</span>`).join("");
    let h = `<div class="sig-head">${esc(CR.heading || "")}</div>
      <div class="sig">
        ${CR.photo ? `<img class="sig-photo" src="${esc(CR.photo)}" alt="">` : ""}
        <div class="sig-text">
          <div class="sig-name">${esc(CR.name || "")}</div>
          <div class="sig-role">${esc(CR.role || "")}</div>
          ${units ? `<div class="sig-units">${units}</div>` : ""}
        </div>
      </div>`;
    const em = (CR.email || "").trim(), ph = (CR.phone || "").trim(), digits = ph.replace(/[^\d]/g, "");
    const subj = encodeURIComponent("Control Duty Report app: suggestion / feature request");
    if (em || ph) {
      h += `<div class="contact"><div class="cnote">${esc(CR.contactNote || "")}</div>` +
        (ph ? `<a class="cbtn" href="tel:+${digits}">📞 Call ${esc(ph)}</a>` : "") +
        (ph && CR.whatsapp ? `<a class="cbtn wa" href="https://wa.me/${digits}?text=${subj}" target="_blank" rel="noopener">WhatsApp ${esc(ph)}</a>` : "") +
        (em ? `<a class="cbtn" href="mailto:${encodeURIComponent(em)}?subject=${subj}">✉ ${esc(em)}</a>` : "") + `</div>`;
    }
    return h;
  }
  function openCard() {
    $("aboutCredit").innerHTML = creditHtml();
    $("aboutAsk").classList.add("hidden"); $("aboutOk").classList.add("hidden"); $("aboutCredit").classList.remove("hidden");
    $("aboutDialog").showModal();
  }
  // Visible credit at the bottom of the app; tap it to open the full card with contact buttons.
  if (CR.showFooter && CR.name) {
    $("creditFoot").innerHTML = `${CR.photo ? `<img src="${esc(CR.photo)}" alt="">` : ""}
      <span><small>${esc(CR.heading || "Developed by")}</small><b>${esc(CR.name)}</b>
      <small>${esc(CR.role || "")}${CR.units && CR.units.length ? " · " + esc(CR.units.join(" | ")) : ""}</small></span>
      <em>Suggestions? Tap here</em>`;
    $("creditFoot").classList.remove("hidden");
    $("creditFoot").addEventListener("click", openCard);
  }
  $("aboutBtn").addEventListener("click", openCard);
  // Hidden shortcut: tap the title bar 5 times (asks for the keyword only if one is set)
  let taps = 0, tapT = null;
  $("hdr").addEventListener("click", () => {
    taps++; clearTimeout(tapT); tapT = setTimeout(() => (taps = 0), 2500);
    if (taps < 5) return;
    taps = 0;
    if (!CR.keyword) return openCard();
    $("aboutKey").value = ""; $("aboutErr").textContent = "";
    $("aboutAsk").classList.remove("hidden"); $("aboutCredit").classList.add("hidden"); $("aboutOk").classList.remove("hidden");
    $("aboutDialog").showModal(); $("aboutKey").focus();
  });
  function checkKey() {
    const ok = CR.keyword && $("aboutKey").value.trim().toLowerCase() === String(CR.keyword).trim().toLowerCase();
    if (!ok) { $("aboutErr").textContent = "Wrong keyword."; return; }
    $("aboutCredit").innerHTML = creditHtml();
    $("aboutAsk").classList.add("hidden"); $("aboutOk").classList.add("hidden"); $("aboutCredit").classList.remove("hidden");
  }
  $("aboutOk").addEventListener("click", checkKey);
  $("aboutKey").addEventListener("keydown", (e) => { if (e.key === "Enter") checkKey(); });
  $("aboutClose").addEventListener("click", () => $("aboutDialog").close());

  // ---------------- Profile (first-time setup) ----------------
  function renderProfile() {
    const p = getProfile();
    $("profileLine").innerHTML = p && p.name
      ? `👤 <b>${esc(p.name)}</b>${p.designation ? " · " + esc(p.designation) : ""}` : "👤 No profile yet";
  }
  function openProfile(first) {
    const p = getProfile() || {};
    $("pTitle").textContent = first ? "Welcome! Set up your profile" : "My Profile";
    $("pIntro").classList.toggle("hidden", !first);
    $("pName").value = p.name || ls.get("ndr-officer", ""); $("pDesig").value = p.designation || "";
    $("pErr").textContent = ""; $("pDialog").showModal();
  }
  $("pDialog").addEventListener("cancel", (e) => { if (!getProfile()) e.preventDefault(); });
  $("pSave").addEventListener("click", () => {
    const name = clean($("pName").value), designation = clean($("pDesig").value);
    if (!name) return ($("pErr").textContent = "Enter your name.");
    const old = profileName();
    ls.set("ndr-profile", { name, designation });
    // update the current report only if it still shows the old/empty name
    if (!state.officer.trim() || state.officer === old) { state.officer = profileName(); fillHeader(); save(true); }
    $("pDialog").close(); renderProfile(); toast("Profile saved on this phone");
  });
  $("profileBtn").addEventListener("click", () => openProfile(false));

  // ---------------- Settings backup (move to a new phone / after clearing browser) ----------------
  $("backupBtn").addEventListener("click", async () => {
    const data = { app: "control-duty-report", version: 1, savedAt: new Date().toISOString(),
      profile: getProfile(), custom };
    const who = ((getProfile() || {}).name || "user").replace(/[^\w]+/g, "_");
    const file = new File([JSON.stringify(data, null, 1)], `ControlDuty_Settings_${who}.json`, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Control Duty settings backup" }); return; }
      catch (e) { if (e.name === "AbortError") return; }
    }
    const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove(); toast("Backup file saved. Keep it safe (e.g. send to yourself).", 4000);
  });
  $("loadBtn").addEventListener("click", () => $("loadInput").click());
  $("loadInput").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch (err) { return toast("This is not a valid backup file.", 3500); }
    if (!data || data.app !== "control-duty-report" || !data.custom) return toast("This is not a Control Duty backup file.", 3500);
    if (!(await ask({ title: "Load backup?", ok: "Load",
      message: `Profile and buildings/floors on this phone will be replaced with the backup` +
        `${data.profile && data.profile.name ? " of <b>" + esc(data.profile.name) + "</b>" : ""}.<br>` +
        `<span class="muted sm">The current report is not changed.</span>` }))) return;
    custom = Object.assign({ buildings: [], extraFloors: {}, hiddenB: [], hiddenF: {}, removed: [] }, data.custom);
    saveCustom();
    if (data.profile && data.profile.name) ls.set("ndr-profile", data.profile);
    renderProfile(); toast("Backup loaded");
  });

  // ---------------- Boot ----------------
  (async () => {
    try {
      const d = await dbGet(KEY);
      if (d && d.findings) state = Object.assign(blankReport(), d);
      await refreshRestore();
    } catch (e) { toast("Storage unavailable: data will not be auto-saved."); }
    fillHeader(); render(); renderProfile();
    if (!getProfile()) openProfile(true);
  })();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  // test hook (used only by automated tests)
  window.__ndr = { get state() { return state; }, set state(v) { state = v; fillHeader(); render(); }, buildWorkbook };
})();
