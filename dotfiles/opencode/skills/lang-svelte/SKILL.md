---
name: lang-svelte
description: Conventions de code Svelte 5 de l'utilisateur. À charger avant d'écrire, modifier ou relire un fichier .svelte ou .svelte.ts.
---

# Svelte 5

- Fichiers CSS, blocs de style et classes : charger aussi le skill `lang-css`
- Runes exclusivement : `$state`, `$props`, `$derived`, `$effect`
- Pas de stores legacy (`writable`, `readable`)
- Imports internes via alias `$lib`
- Props : `let { children } = $props()`
- Suppression d'une classe ou d'un pseudo-élément : chercher à la main les règles `:global(...)` qui le visent ; `svelte-check` reste à 0 et l'effet visuel disparaît en silence
- Vérification d'un artefact construit (HTML/CSS minifié, bundle) : extraire verbatim avec `node -e` et compter les occurrences, en chemins absolus. Ne jamais conclure sur un motif deviné : `grep -c` compte des lignes (fichier minifié = une ligne), classes suffixées (`class="band svelte-x"`), `:after` en deux-points simple, espaces retirés des media queries mais gardés dans `calc()`
