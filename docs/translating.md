# Translating

All the texts are in `public/locales`, one file per language. English is the reference; the code never contains a text shown to the user.

## Add a language

1. Copy `public/locales/en.js` to a file named after the [language code](https://en.wikipedia.org/wiki/List_of_ISO_639_language_codes), for example `es.js`.
2. Change the first line, then translate the messages. Keep the keys as they are.

   ```js
   registerLocale("es", "Español", {
     "steps.photo": "1. Foto",
   ```

3. Load the file in `public/index.html`, next to the others:

   ```html
   <script defer src="locales/es.js"></script>
   ```

The language then appears in the menu, and is chosen automatically when the browser asks for it.

## Placeholders

Words in braces are replaced: `"Scene {number}"` becomes “Scene 3”. Keep the names, and move them wherever the sentence needs them. Numbers follow the language (0.7 or 0,7).

## Plurals

A message that depends on a number has one text per plural form:

```js
"shapes.found": { one: "{count} shape found", other: "{count} shapes found" },
```

The forms are those of [`Intl.PluralRules`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules): `zero`, `one`, `two`, `few`, `many`, `other`. Use the ones your language needs. `other` is required, and is used when a form is missing.

## Touch screens

A key ending in `.touch` replaces the general one on phones and tablets, where there is no keyboard, wheel or right-click. For example, `hint.step3.touch` says “Tap” where `hint.step3` says “Click”.

## Colours and positions

The list of shapes builds names such as “Dark blue, top left” from `color.*`, `position.*` and `shape.*`. Change the order of the words in `color.dark`, `color.light`, `shape.frame` and `shape.listItem`.

## Use a text in the code

- In HTML: `data-i18n="key"` for the content, `data-i18n-title` for the tooltip, `data-i18n-label` for the accessible name.
- In JavaScript: `t("key", { placeholder: value })`.

## Check

Run the [tests](../README.md#tests). They fail when a key is missing, when a placeholder is different, or when a text is empty on screen.
