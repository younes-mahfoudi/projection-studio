"use strict";

/* Projects are kept in this browser (IndexedDB) and can be exported to a file. */

const DATABASE = "projection-studio", STORE = "projects";
const LAST_PROJECT_KEY = "projection-studio.last";

let database = null;
let saveStatus = "";   // "", "pending", "saved" or "failed"
let saveTimer = 0;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function inStore(mode, action) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, mode), request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

function setSaveStatus(status) {
  saveStatus = status;
  byId("save-status").textContent = status ? t(`save.${status}`) : "";
}

/* Saves a little later, once the changes calm down. */
function markChanged() {
  if (!app.project?.photo) return;
  setSaveStatus("pending");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}

async function saveNow() {
  clearTimeout(saveTimer);
  const { project } = app;
  if (!project?.photo) return;
  if (!database) { setSaveStatus("failed"); return; }
  project.updated = Date.now();
  try {
    await inStore("readwrite", (store) => store.put(project));
    writeStorage(LAST_PROJECT_KEY, project.id);
    if (app.project === project) setSaveStatus("saved");
  } catch (error) {
    console.error(error);
    setSaveStatus("failed");
    toast(t("error.save"));
  }
}

async function openProject(project) {
  const bitmap = await createImageBitmap(project.photo);
  app.project = project;
  setPhotoCanvas(bitmap);
  startSession();
  project.lastCorners = null;
  straightenPhoto(true);
  project.scenes.forEach(ensureEffects);
  app.step = 0;
  setSaveStatus("saved");
  setStep(project.shapes.length ? 3 : 1);
}

function closeProject() {
  clearTimeout(saveTimer);
  if (projector.view && !projector.view.closed) projector.view.close();
  app.project = app.photo = app.surface = null;
  app.step = 1;
  app.selection.clear();
  undoStack.length = redoStack.length = 0;
  setSaveStatus("");
  refreshUi();
}

/* ---------- project window ---------- */

async function refreshProjectList() {
  const projects = database ? await inStore("readonly", (store) => store.getAll()) : [];
  projects.sort((a, b) => b.updated - a.updated);
  if (!projects.length) {
    const empty = document.createElement("p");
    empty.textContent = t("projects.none");
    byId("project-list").replaceChildren(empty);
    return;
  }
  byId("project-list").replaceChildren(...projects.map(createProjectRow));
}

function createProjectRow(project) {
  const row = document.createElement("div"), open = document.createElement("button"), remove = document.createElement("button");
  const isOpen = project.id === app.project?.id;
  row.className = "project-row";
  open.textContent = isOpen ? t("projects.current", { name: projectName(project) }) : projectName(project);
  open.onclick = async () => {
    byId("projects-dialog").close();
    if (isOpen) return;
    await saveNow();
    openProject(project);
  };
  remove.textContent = t("projects.delete");
  remove.setAttribute("aria-label", t("projects.deleteNamed", { name: projectName(project) }));
  /* Deleting cannot be undone: the second click confirms. */
  remove.onclick = async () => {
    if (!remove.dataset.confirm) {
      remove.dataset.confirm = "true";
      remove.textContent = t("projects.confirmDelete");
      remove.removeAttribute("aria-label");
      return;
    }
    await inStore("readwrite", (store) => store.delete(project.id));
    if (project.id === app.project?.id) closeProject();
    refreshProjectList();
  };
  row.append(open, remove);
  return row;
}

/* ---------- files ---------- */

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(url) {
  const comma = url.indexOf(","), type = /^data:([^;,]*)/.exec(url)[1];
  return new Blob([Uint8Array.from(atob(url.slice(comma + 1)), (char) => char.charCodeAt(0))], { type });
}

async function serializeProject(project) {
  const media = await Promise.all(project.media.map(async (item) => ({ ...item, blob: await blobToDataUrl(item.blob) })));
  return JSON.stringify({ ...project, format: PROJECT_FORMAT, photo: await blobToDataUrl(project.photo), media });
}

function parseProject(text) {
  const { format, ...data } = JSON.parse(text);
  if (format !== PROJECT_FORMAT && format !== LEGACY_FORMAT) throw new Error("Unknown file format");
  const project = format === LEGACY_FORMAT ? migrateLegacyProject(data) : data;
  project.id = uid(); // never overwrites a project already saved here
  project.photo = dataUrlToBlob(project.photo);
  project.media.forEach((item) => { item.blob = dataUrlToBlob(item.blob); });
  return project;
}

async function exportProject() {
  const link = document.createElement("a"), text = await serializeProject(app.project);
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = `${projectName(app.project).replace(/[\\/:*?"<>|]/g, "-")}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

async function importFile(file) {
  byId("projects-dialog").close();
  try {
    const project = parseProject(await file.text());
    await saveNow();
    await openProject(project);
    markChanged();
  } catch (error) {
    console.warn(error);
    toast(t("error.import"));
  }
}

function bindStorage() {
  const dialog = byId("projects-dialog");
  byId("projects").onclick = async () => {
    await saveNow();
    await refreshProjectList();
    byId("project-export").disabled = !app.project;
    dialog.showModal();
  };
  byId("projects-close").onclick = () => dialog.close();
  byId("project-new").onclick = async () => { await saveNow(); closeProject(); dialog.close(); };
  byId("project-example").onclick = () => { dialog.close(); openExample(); };
  byId("project-export").onclick = exportProject;
  byId("project-import").onclick = () => byId("project-input").click();
  byId("project-input").onchange = (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) importFile(file);
  };
}
