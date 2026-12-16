"use strict";

const fileInput = document.getElementById("fileInput");
const dropzone = document.getElementById("dropzone");
const uploadStatus = document.getElementById("uploadStatus");
const pageWarning = document.getElementById("pageWarning");
const searchInput = document.getElementById("searchInput");
const statusFilter = document.getElementById("statusFilter");
const categoryFilter = document.getElementById("categoryFilter");
const resultCount = document.getElementById("resultCount");
const macroList = document.getElementById("macroList");
const clearButton = document.getElementById("clearButton");
const downloadAllButton = document.getElementById("downloadAllButton");

let macros = [];
let importedNames = [];
let expectedCount = 0;
let hasNextPage = false;
let loadGeneration = 0;

const blockTags = new Set(["ADDRESS", "ARTICLE", "BLOCKQUOTE", "DIV", "DL", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "LI", "MAIN", "OL", "P", "PRE", "SECTION", "TABLE", "TR", "UL"]);

function htmlToText(html) {
  const documentFromHtml = new DOMParser().parseFromString(String(html ?? ""), "text/html");
  documentFromHtml.querySelectorAll("script, style, template, noscript").forEach(node => node.remove());

  function read(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || "";
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_NODE) return "";
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName === "BR") return "\n";

    const tag = node.nodeType === Node.ELEMENT_NODE ? node.tagName : "";
    const children = Array.from(node.childNodes, read).join("");

    if (tag === "A") {
      const href = node.getAttribute("href")?.trim() || "";
      const label = children.trim();
      if (!href) return children;
      if (!label) return href;
      return label === href ? children : `${children} (${href})`;
    }

    if (tag === "LI") return "\n• " + children.trim() + "\n";
    return blockTags.has(tag) ? "\n" + children.trim() + "\n" : children;
  }

  return read(documentFromHtml.body)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function asText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

function getMacroArray(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.macros)) return data.macros;
  if (data && data.macro && typeof data.macro === "object") return [data.macro];
  throw new Error("I couldn't find a 'macros' list in this JSON file.");
}

function normalizeMacro(macro, sourceName, index) {
  const actions = Array.isArray(macro.actions) ? macro.actions : [];
  const messages = [];
  const otherActions = [];

  for (const action of actions) {
    const field = String(action?.field || "");
    const value = asText(action?.value);

    if (/^comment_value(_html)?$/i.test(field)) {
      const text = /_html$/i.test(field) ? htmlToText(value) : value;
      if (text.trim()) messages.push({ field, text });
    } else if (field || value) {
      otherActions.push({
        field: field || "Action",
        value: /<\/?[a-z][\s\S]*>/i.test(value) ? htmlToText(value) : value
      });
    }
  }

  const title = String(macro.title || macro.raw_title || `Untitled macro ${index + 1}`);
  const category = title.includes("::") ? title.split("::")[0].trim() : "Uncategorized";
  const active = macro.active === true || String(macro.active).toLowerCase() === "true";

  return {
    id: macro.id == null ? `${sourceName}:${index}:${title}` : String(macro.id),
    title,
    description: String(macro.description || ""),
    active,
    category,
    updatedAt: String(macro.updated_at || ""),
    messages,
    otherActions,
    searchText: [title, macro.description || "", ...messages.map(m => m.text), ...otherActions.flatMap(a => [a.field, a.value])].join(" ").toLocaleLowerCase()
  };
}

async function loadFiles(fileList) {
  const generation = ++loadGeneration;
  const chosen = Array.from(fileList || []).filter(file =>
    file.name.toLowerCase().endsWith(".json") || file.type === "application/json"
  );

  if (!chosen.length) {
    return showStatus("Choose a .json file exported from Zendesk.", "error");
  }

  const collected = [];
  const errors = [];
  let expected = 0;
  let pending = false;

  for (const file of chosen) {
    try {
      const fileText = await file.text();
      if (generation !== loadGeneration) return;

      const data = JSON.parse(fileText);
      const list = getMacroArray(data);

      if (data && !Array.isArray(data)) {
        const count = Number(data.count);
        if (Number.isFinite(count)) expected = Math.max(expected, count);
        if (data.next_page) pending = true;
      }

      list.forEach((macro, index) => collected.push(normalizeMacro(macro, file.name, index)));
    } catch (error) {
      if (generation !== loadGeneration) return;
      errors.push(`${file.name}: ${error.message || "could not be read"}`);
    }
  }

  if (generation !== loadGeneration) return;

  if (!collected.length) {
    return showStatus(errors.length ? errors.join("\n") : "No macros were found in the selected files.", "error");
  }

  const byId = new Map();

  for (const macro of collected) {
    const prior = byId.get(macro.id);
    if (!prior || macro.updatedAt > prior.updatedAt) byId.set(macro.id, macro);
  }

  macros = Array.from(byId.values()).sort((a, b) => a.title.localeCompare(b.title));
  importedNames = chosen.map(file => file.name);
  expectedCount = expected;
  hasNextPage = pending;

  searchInput.disabled = false;
  statusFilter.disabled = false;
  categoryFilter.disabled = false;
  clearButton.hidden = false;
  downloadAllButton.hidden = false;

  populateCategories();
  render();

  showStatus(
    `Loaded ${macros.length} macros from ${chosen.length} file${chosen.length === 1 ? "" : "s"}${errors.length ? `. Some files had errors: ${errors.join("; ")}` : "."}`,
    errors.length ? "warn" : "info"
  );

  if (expectedCount > macros.length) {
    pageWarning.hidden = false;

    const guidance = hasNextPage
      ? "Download the remaining pages from Zendesk using the next_page links, then select all pages together."
      : "You may have selected only part of the export. Download all pages from Zendesk and select them together.";

    pageWarning.textContent = `This export indicates ${expectedCount} total macros, but ${macros.length} are loaded. ${guidance}`;
  } else {
    pageWarning.hidden = true;
    pageWarning.textContent = "";
  }
}

function showStatus(message, kind) {
  uploadStatus.hidden = !message;
  uploadStatus.className = `notice ${kind || "info"}`;
  uploadStatus.textContent = message;
}

function populateCategories() {
  const current = categoryFilter.value || "all";
  const categories = [...new Set(macros.map(m => m.category))].sort((a, b) => a.localeCompare(b));

  categoryFilter.replaceChildren(new Option("All categories", "all"));
  for (const category of categories) categoryFilter.add(new Option(category, category));
  categoryFilter.value = categories.includes(current) ? current : "all";
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : `Updated ${date.toLocaleDateString()}`;
}

function makeMacroCard(macro) {
  const card = element("article", "macro-card");
  const top = element("div", "card-top");
  const identity = element("div");
  const titleLine = element("div", "title-line");

  titleLine.append(element("h2", "macro-title", macro.title));
  titleLine.append(element("span", `badge ${macro.active ? "active" : "inactive"}`, macro.active ? "Active" : "Inactive"));
  identity.append(titleLine);

  const meta = [
    macro.category !== "Uncategorized" ? macro.category : "",
    formatDate(macro.updatedAt)
  ].filter(Boolean).join(" · ");

  if (meta) identity.append(element("div", "macro-meta", meta));

  const copy = element("button", "copy-button", "Copy message");
  copy.type = "button";
  copy.disabled = macro.messages.length === 0;
  copy.title = macro.messages.length ? "Copy the macro message text" : "No comment message in this macro";

  copy.addEventListener("click", async () => {
    const content = macro.messages.map(message => message.text).join("\n\n");

    try {
      await navigator.clipboard.writeText(content);
      copy.textContent = "Copied";
      window.setTimeout(() => { copy.textContent = "Copy message"; }, 1400);
    } catch {
      copy.textContent = "Select text to copy";
    }
  });

  top.append(identity, copy);
  card.append(top);

  if (macro.description) card.append(element("p", "description", macro.description));

  if (macro.messages.length) {
    macro.messages.forEach((message, index) => {
      const block = element("section", "message-block");
      const label = element("div", "message-label", macro.messages.length > 1 ? `Message ${index + 1}` : "Macro message");
      block.append(label, element("pre", "message-text", message.text));
      card.append(block);
    });
  } else {
    const empty = element("div", "message-block");
    empty.append(element("div", "message-label", "No comment message in this macro"));
    card.append(empty);
  }

  if (macro.otherActions.length) {
    const details = element("details", "other-actions");
    details.open = true;
    details.append(element("summary", "", `Other actions (${macro.otherActions.length})`));

    for (const action of macro.otherActions) {
      const row = element("div", "action-row");
      row.append(element("div", "action-name", action.field), element("div", "action-value", action.value));
      details.append(row);
    }

    card.append(details);
  }

  return card;
}

function render() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const status = statusFilter.value;
  const category = categoryFilter.value;

  const visible = macros.filter(macro => {
    const statusMatch = status === "all" || (status === "active" ? macro.active : !macro.active);
    const categoryMatch = category === "all" || macro.category === category;
    return statusMatch && categoryMatch && (!query || macro.searchText.includes(query));
  });

  const messageCount = macros.reduce((sum, macro) => sum + macro.messages.length, 0);

  resultCount.textContent = macros.length
    ? `Showing ${visible.length} of ${macros.length} macros · ${messageCount} message${messageCount === 1 ? "" : "s"}${importedNames.length ? ` · ${importedNames.length} file${importedNames.length === 1 ? "" : "s"} loaded` : ""}`
    : "No macros loaded yet.";

  macroList.replaceChildren();

  if (!macros.length) {
    macroList.append(element("div", "empty", "Load your Zendesk JSON export to start browsing."));
  } else if (!visible.length) {
    const empty = element("div", "empty");
    empty.append(element("strong", "", "No matching macros"), document.createTextNode("Try a different search or filter."));
    macroList.append(empty);
  } else {
    const fragment = document.createDocumentFragment();
    visible.forEach(macro => fragment.append(makeMacroCard(macro)));
    macroList.append(fragment);
  }
}

function formatMacroForTextFile(macro) {
  const sections = [
    `Macro: ${macro.title}`,
    `Status: ${macro.active ? "Active" : "Inactive"}`,
    `Category: ${macro.category}`
  ];

  if (macro.updatedAt) sections.push(`Last updated: ${macro.updatedAt}`);
  if (macro.description) sections.push(`Description:\n${macro.description}`);

  if (macro.messages.length) {
    const messages = macro.messages.map((message, index) => {
      const label = macro.messages.length > 1 ? `Message ${index + 1}:` : "Macro message:";
      return `${label}\n${message.text}`;
    });

    sections.push(messages.join("\n\n"));
  } else {
    sections.push("Macro message:\n(No comment message)");
  }

  if (macro.otherActions.length) {
    sections.push(`Other actions:\n${macro.otherActions.map(action => `${action.field}:\n${action.value}`).join("\n\n")}`);
  }

  return sections.join("\n\n");
}

function dateStamp(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function downloadAllMacros() {
  if (!macros.length) return;

  const separator = `\n\n${"=".repeat(72)}\n\n`;
  const content = macros.map(formatMacroForTextFile).join(separator);
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `zendesk-macros-${dateStamp(new Date())}.txt`;
  document.body.append(link);
  link.click();
  link.remove();

  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  downloadAllButton.textContent = "Downloaded";
  window.setTimeout(() => {
    downloadAllButton.textContent = "Download all macros (.txt)";
  }, 1400);
}

function clearAll() {
  loadGeneration += 1;
  macros = [];
  importedNames = [];
  expectedCount = 0;
  hasNextPage = false;
  fileInput.value = "";
  searchInput.value = "";
  searchInput.disabled = true;
  statusFilter.value = "all";
  statusFilter.disabled = true;
  categoryFilter.replaceChildren(new Option("All categories", "all"));
  categoryFilter.disabled = true;
  clearButton.hidden = true;
  downloadAllButton.hidden = true;
  pageWarning.hidden = true;
  uploadStatus.hidden = true;
  render();
}

fileInput.addEventListener("change", event => loadFiles(event.target.files));
searchInput.addEventListener("input", render);
statusFilter.addEventListener("change", render);
categoryFilter.addEventListener("change", render);
clearButton.addEventListener("click", clearAll);
downloadAllButton.addEventListener("click", downloadAllMacros);

["dragenter", "dragover"].forEach(type => dropzone.addEventListener(type, event => {
  event.preventDefault();
  dropzone.classList.add("dragover");
}));

["dragleave", "drop"].forEach(type => dropzone.addEventListener(type, event => {
  event.preventDefault();
  dropzone.classList.remove("dragover");
}));

dropzone.addEventListener("drop", event => loadFiles(event.dataTransfer.files));
