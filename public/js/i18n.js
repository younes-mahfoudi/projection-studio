"use strict";

/*
 * Translation layer. Each file in /locales calls registerLocale().
 * Messages accept {placeholders}. A message can also be an object of plural
 * forms ({ one, other, ... }), chosen from params.count with Intl.PluralRules.
 * On phones and tablets, "key.touch" is used instead of "key" when it exists.
 */

const DEFAULT_LOCALE = "en";
const LOCALE_STORAGE_KEY = "projection-studio.locale";

const usesTouch = matchMedia("(hover: none) and (pointer: coarse)").matches;

const locales = {};
let activeLocale = DEFAULT_LOCALE;
let pluralRules = new Intl.PluralRules(DEFAULT_LOCALE);
let numberFormat = new Intl.NumberFormat(DEFAULT_LOCALE, { maximumFractionDigits: 2 });

function registerLocale(code, name, messages) {
  locales[code] = { name, messages };
}

function findMessage(key) {
  const messages = locales[activeLocale]?.messages, fallback = locales[DEFAULT_LOCALE]?.messages;
  return (usesTouch ? messages?.[`${key}.touch`] : undefined) ?? messages?.[key] ?? fallback?.[key];
}

function t(key, params = {}) {
  let message = findMessage(key);
  if (message === undefined) {
    console.warn(`Missing translation: ${key}`);
    return key;
  }
  if (typeof message === "object") message = message[pluralRules.select(params.count)] ?? message.other;
  return message.replace(/\{(\w+)\}/g, (match, name) => {
    const value = params[name];
    if (value === undefined) return match;
    return typeof value === "number" ? numberFormat.format(value) : String(value);
  });
}

const formatList = (items) => new Intl.ListFormat(activeLocale, { type: "conjunction" }).format(items);
const capitalize = (text) => text.charAt(0).toLocaleUpperCase(activeLocale) + text.slice(1);

/* "fr-CA" matches "fr-CA" first, then "fr". */
function matchLocale(tags) {
  for (const tag of tags) {
    const wanted = String(tag || "").toLowerCase();
    const codes = Object.keys(locales);
    const found = codes.find((code) => code.toLowerCase() === wanted)
      || codes.find((code) => code.toLowerCase() === wanted.split("-")[0]);
    if (found) return found;
  }
  return DEFAULT_LOCALE;
}

function readStorage(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private browsing: keep going */ }
}

/* Order: ?lang= in the address, last choice, browser languages, English. */
function detectLocale() {
  const requested = new URLSearchParams(location.search).get("lang");
  return matchLocale([requested, readStorage(LOCALE_STORAGE_KEY), ...(navigator.languages || [])]);
}

function setLocale(code) {
  activeLocale = locales[code] ? code : DEFAULT_LOCALE;
  pluralRules = new Intl.PluralRules(activeLocale);
  numberFormat = new Intl.NumberFormat(activeLocale, { maximumFractionDigits: 2 });
}

/* Fills every element marked data-i18n, data-i18n-title or data-i18n-label. */
function translateDocument() {
  document.documentElement.lang = activeLocale;
  document.title = t("app.title");
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll("[data-i18n-label]").forEach((el) => { el.setAttribute("aria-label", t(el.dataset.i18nLabel)); });
}
